using System.IO.Compression;
using static System.Buffers.Binary.BinaryPrimitives;

internal readonly record struct DecodedSiteIcon(byte[] Bytes,int Width,int Height,bool IsPng)
{
    public int ShortSide => Math.Min(Width,Height);
    public int Area => Width*Height;
    public bool IsHighResolutionPng => IsPng && ShortSide>=128;
    int Tier => ShortSide>=128 ? 2 : ShortSide>=64 ? 1 : 0;
    public bool BetterThan(DecodedSiteIcon other) =>
        (Tier,IsPng,Area,ShortSide).CompareTo((other.Tier,other.IsPng,other.Area,other.ShortSide))>0;
}

// Accept only bounded raster data. Rebuild a new PNG from scanlines, never send
// an original file, SVG, animation, embedded profile or text chunk to the view.
static class SiteIconPng
{
    static ReadOnlySpan<byte> Magic => [137,80,78,71,13,10,26,10];
    const int MaxSide = 256;
    internal const int MaxPngSide = 512;

    public static byte[] Sanitize(ReadOnlySpan<byte> file,bool cached=false) => SanitizeWithDimensions(file,cached).Bytes;

    internal static DecodedSiteIcon SanitizeWithDimensions(ReadOnlySpan<byte> file,bool cached=false)
    {
        if (file.Length>128*1024) throw new InvalidDataException();
        if (file.StartsWith(Magic)) return DecodePng(ParsePng(file,cached ? MaxSide : MaxPngSide),cached);
        if (file.Length<6 || ReadUInt32LittleEndian(file)!=0x10000) throw new InvalidDataException();
        int frames = ReadUInt16LittleEndian(file[4..]);
        int directoryEnd = 6+16*frames;
        if (frames is <1 or >32 || file.Length<directoryEnd) throw new InvalidDataException();

        // Reject any out-of-bounds entry before inspecting individual frames.
        Span<(int Offset,int Size)> entries = stackalloc (int,int)[frames];
        for (int i=0;i<frames;i++)
        {
            var entry = file[(6+i*16)..];
            int size = ReadInt32LittleEndian(entry[8..]), offset = ReadInt32LittleEndian(entry[12..]);
            if (offset<directoryEnd || size<8 || size>file.Length-offset) throw new InvalidDataException();
            entries[i] = (offset,size);
        }

        ReadOnlySpan<byte> bestFrame = default;
        Png? bestPng = null;
        Dib bestDib = default;
        int bestArea = 0, bestQuality = 0;
        foreach (var (offset,size) in entries)
        {
            var frame = file.Slice(offset,size);
            Png? png = null;
            Dib dib = default;
            int area, quality;
            if (frame.StartsWith(Magic))
            {
                try { png = ParsePng(frame,MaxSide); }
                catch (InvalidDataException) { continue; }
                area = png.Width*png.Height;
                quality = int.MaxValue; // PNG wins over any DIB of equal area.
            }
            else
            {
                if (!TryDib(frame,out dib)) continue;
                area = dib.Width*dib.Height;
                quality = dib.Bits;
            }
            if (area<bestArea || area==bestArea && quality<bestQuality) continue;
            if (area==bestArea && quality==bestQuality && size<=bestFrame.Length) continue;
            bestArea = area;
            bestQuality = quality;
            bestFrame = frame;
            bestPng = png;
            bestDib = dib;
        }
        // Decode just one frame. A pixel error fails the whole request.
        if (bestFrame.IsEmpty) throw new InvalidDataException();
        return bestPng!=null ? DecodePng(bestPng,cached) : DecodeDib(bestFrame,bestDib,cached);
    }

    readonly record struct Dib(int Width,int Height,int Bits,int Colors,int XorStride,int AndStride);

    static bool TryDib(ReadOnlySpan<byte> frame,out Dib dib)
    {
        dib = default;
        if (frame.Length<40 || ReadInt32LittleEndian(frame)!=40 || ReadUInt16LittleEndian(frame[12..])!=1 ||
            ReadInt32LittleEndian(frame[16..])!=0)
            return false;
        int width = ReadInt32LittleEndian(frame[4..]), doubled = ReadInt32LittleEndian(frame[8..]);
        int bits = ReadUInt16LittleEndian(frame[14..]), colors = ReadInt32LittleEndian(frame[32..]);
        if (width is <1 or >MaxSide || doubled is <2 or >2*MaxSide || doubled%2!=0 ||
            bits is not (1 or 4 or 8 or 24 or 32)) return false;
        int maxColors = bits<=8 ? 1<<bits : 0;
        if (colors<0 || colors>maxColors) return false;
        if (colors==0) colors = maxColors;
        int height = doubled/2, xorStride = ((width*bits+31)/32)*4, andStride = ((width+31)/32)*4;
        int remaining = frame.Length-40-colors*4-height*xorStride;
        if (remaining<height*andStride && !(bits==32 && remaining==0)) return false;
        dib = new(width,height,bits,colors,xorStride,andStride);
        return true;
    }

    // Packed PNG and DIB samples both start in the most significant bits.
    static int Sample(ReadOnlySpan<byte> row,int x,int bits)
        => (row[x*bits/8]>>(8-bits-x*bits%8)) & ((1<<bits)-1);

    static DecodedSiteIcon DecodeDib(ReadOnlySpan<byte> frame,Dib dib,bool cached)
    {
        var (width,height,bits,colors,xorStride,andStride) = dib;
        var pixels = frame.Slice(40+colors*4,height*xorStride);
        var mask = frame[(40+colors*4+pixels.Length)..];
        int stride = width*4+1;
        var raw = new byte[height*stride];
        bool hasAlpha = false;
        for (int y=0;y<height;y++)
        {
            var row = pixels.Slice((height-1-y)*xorStride,xorStride);
            for (int x=0;x<width;x++)
            {
                var output = raw.AsSpan(y*stride+1+x*4,4);
                ReadOnlySpan<byte> bgr;
                if (bits<=8)
                {
                    int index = Sample(row,x,bits);
                    if (index>=colors) throw new InvalidDataException();
                    bgr = frame[(40+index*4)..];
                }
                else bgr = row[(x*(bits/8))..];
                output[0] = bgr[2];
                output[1] = bgr[1];
                output[2] = bgr[0];
                if (bits==32)
                {
                    output[3] = bgr[3];
                    hasAlpha |= bgr[3]!=0;
                }
            }
        }
        if (!hasAlpha && !mask.IsEmpty)
        {
            for (int y=0;y<height;y++)
            {
                var row = mask.Slice((height-1-y)*andStride,andStride);
                for (int x=0;x<width;x++)
                    raw[y*stride+4+x*4] = Sample(row,x,1)==1 ? (byte)0 : (byte)255;
            }
        }
        return Encode(width,height,raw,isPng:false,cached);
    }

    sealed record Png(int Width,int Height,int Depth,int Color,int Channels,byte[] Palette,byte[] Alpha,byte[] Data);

    static Png ParsePng(ReadOnlySpan<byte> file,int limit)
    {
        var chunks = file[8..];
        var header = Chunk(ref chunks,out var type);
        if (type!=0x49484452 || header.Length!=13 || header[10]!=0 || header[11]!=0 || header[12]!=0)
            throw new InvalidDataException();
        int width = ReadInt32BigEndian(header), height = ReadInt32BigEndian(header[4..]);
        int depth = header[8], color = header[9];
        if (width<1 || width>limit || height<1 || height>limit ||
            (depth!=8 && !(depth is 1 or 2 or 4 && color is 0 or 3))) throw new InvalidDataException();
        int channels = color switch { 0 or 3=>1, 2=>3, 4=>2, 6=>4, _=>throw new InvalidDataException() };
        byte[]? palette = null, alpha = null;
        bool started = false, ended = false;
        using var data = new MemoryStream();
        for (int count=1;count<128;count++) // Include IHDR and IEND.
        {
            var bytes = Chunk(ref chunks,out type);
            switch (type)
            {
                case 0x504c5445: // PLTE
                    int maxColors = color==3 ? 1<<depth : 256;
                    if (started || palette!=null || alpha!=null || color is 0 or 4 ||
                        bytes.Length<3 || bytes.Length>3*maxColors || bytes.Length%3!=0)
                        throw new InvalidDataException();
                    palette = bytes.ToArray();
                    break;
                case 0x74524e53: // tRNS
                    if (started || alpha!=null || color is 4 or 6) throw new InvalidDataException();
                    if (color==3)
                    {
                        if (palette==null || bytes.Length>palette.Length/3) throw new InvalidDataException();
                    }
                    else
                    {
                        if (bytes.Length!=2*channels) throw new InvalidDataException();
                        for (int i=0;i<bytes.Length;i+=2)
                            if (ReadUInt16BigEndian(bytes[i..])>=1<<depth) throw new InvalidDataException();
                    }
                    alpha = bytes.ToArray();
                    break;
                case 0x49444154: // IDAT
                    if (ended || color==3 && palette==null) throw new InvalidDataException();
                    started = true;
                    data.Write(bytes);
                    break;
                case 0x49454e44: // IEND
                    if (bytes.Length!=0 || !chunks.IsEmpty || data.Length==0) throw new InvalidDataException();
                    return new(width,height,depth,color,channels,palette ?? [],alpha ?? [],data.ToArray());
                default:
                    // Reject unknown critical chunks and all APNG control / frame chunks.
                    if ((type&0x20000000)==0 || type is 0x6163544c or 0x6663544c or 0x66644154)
                        throw new InvalidDataException();
                    ended = started;
                    break;
            }
        }
        throw new InvalidDataException();
    }

    // ZLibStream can report EOF even when its checksum was cut off. A complete
    // stream ends at the inflater, without asking the source for another byte.
    // Deliver the final byte separately so read-ahead cannot hide trailing data.
    sealed class ZlibInput(byte[] data) : MemoryStream(data,writable:false)
    {
        int Limit(int count)
        {
            if (count==0) return 0;
            int remaining = (int)(Length-Position);
            if (remaining==0) throw new InvalidDataException();
            return remaining==1 ? 1 : Math.Min(count,remaining-1);
        }

        public override int Read(byte[] buffer,int offset,int count)
            => base.Read(buffer,offset,Limit(count));
        public override int Read(Span<byte> buffer)
            => base.Read(buffer[..Limit(buffer.Length)]);
    }

    static DecodedSiteIcon DecodePng(Png png,bool cached)
    {
        var (width,height,depth,color,channels,palette,alpha,data) = png;
        int rowSize = (width*depth*channels+7)/8, bpp = Math.Max(1,(depth*channels+7)/8);
        using var source = new ZlibInput(data);
        using var inflater = new ZLibStream(source,CompressionMode.Decompress);
        var row = new byte[rowSize];
        var above = new byte[rowSize];
        int stride = 1+width*4;
        var raw = new byte[stride*height];
        for (int y=0;y<height;y++)
        {
            int filter = inflater.ReadByte();
            if (filter is <0 or >4 || inflater.ReadAtLeast(row,rowSize,false)!=rowSize) throw new InvalidDataException();
            Unfilter(row,above,bpp,filter);
            for (int x=0;x<width;x++)
            {
                var pixel = raw.AsSpan(y*stride+1+x*4,4);
                pixel[3] = 255;
                switch (color)
                {
                    case 0:
                        int gray = Sample(row,x,depth);
                        pixel[..3].Fill((byte)(gray*255/((1<<depth)-1)));
                        if (alpha.Length!=0 && gray==alpha[1]) pixel[3] = 0;
                        break;
                    case 2:
                        row.AsSpan(x*3,3).CopyTo(pixel);
                        if (alpha.Length!=0 && pixel[0]==alpha[1] && pixel[1]==alpha[3] && pixel[2]==alpha[5])
                            pixel[3] = 0;
                        break;
                    case 3:
                        int index = Sample(row,x,depth);
                        if (index>=palette.Length/3) throw new InvalidDataException();
                        palette.AsSpan(index*3,3).CopyTo(pixel);
                        if (index<alpha.Length) pixel[3] = alpha[index];
                        break;
                    case 4:
                        pixel[..3].Fill(row[x*2]);
                        pixel[3] = row[x*2+1];
                        break;
                    case 6:
                        row.AsSpan(x*4,4).CopyTo(pixel);
                        break;
                }
            }
            (row,above) = (above,row);
        }
        if (inflater.ReadByte()!=-1 || source.Position!=source.Length) throw new InvalidDataException();
        return Encode(width,height,raw,isPng:true,cached);
    }

    static void Unfilter(Span<byte> row,ReadOnlySpan<byte> above,int bpp,int filter)
    {
        if (filter==0) return;
        for (int i=0;i<row.Length;i++)
        {
            int left = i<bpp ? 0 : row[i-bpp], up = above[i], diagonal = i<bpp ? 0 : above[i-bpp];
            int predictor = filter switch {
                1 => left, 2 => up, 3 => (left+up)/2, _ => Paeth(left,up,diagonal)
            };
            row[i] = unchecked((byte)(row[i]+predictor));
        }
    }

    static int Paeth(int a,int b,int c)
    {
        int p = a+b-c;
        int pa = Math.Abs(p-a), pb = Math.Abs(p-b), pc = Math.Abs(p-c);
        return pa<=pb && pa<=pc ? a : pb<=pc ? b : c;
    }

    static ReadOnlySpan<byte> Chunk(ref ReadOnlySpan<byte> input,out uint type)
    {
        if (input.Length<12) throw new InvalidDataException();
        int length = ReadInt32BigEndian(input);
        if (length<0 || length>input.Length-12 || Crc(input.Slice(4,length+4))!=ReadUInt32BigEndian(input[(length+8)..]))
            throw new InvalidDataException();
        type = ReadUInt32BigEndian(input[4..]);
        var data = input.Slice(8,length);
        input = input[(length+12)..];
        return data;
    }

    static uint Crc(ReadOnlySpan<byte> data)
    {
        uint value = uint.MaxValue;
        foreach (var b in data)
        {
            value ^= b;
            for (int i=0;i<8;i++) value = (value>>1)^((value&1)==1 ? 0xedb88320U : 0);
        }
        return ~value;
    }

    // Rows already include a zero filter byte. Trim before resampling so even
    // a single faint edge pixel counts, and never infer a margin from RGB.
    static (int,int,byte[]) Trim(int width,int height,byte[] raw)
    {
        int left = width, top = height, right = -1, bottom = -1;
        int stride = width*4+1;
        for (int y=0;y<height;y++)
        for (int x=0;x<width;x++)
        {
            if (raw[y*stride+x*4+4]==0) continue;
            if (x==0 || y==0 || x==width-1 || y==height-1) return (width,height,raw);
            left = Math.Min(left,x);
            right = Math.Max(right,x);
            top = Math.Min(top,y);
            bottom = y;
        }
        int w = right-left+1, h = bottom-top+1;
        if (right<0 || 4*Math.Max(w,h)>=3*Math.Max(width,height)) return (width,height,raw);

        static int Margin(int side,int near,int far) =>
            Math.Min(Math.Min(near,far),Math.Max(1,(side*6+50)/100));
        int dx = Margin(w,left,width-1-right), dy = Margin(h,top,height-1-bottom);
        w += 2*dx;
        h += 2*dy;
        var cropped = new byte[(w*4+1)*h];
        for (int y=0;y<h;y++)
            raw.AsSpan((top-dy+y)*stride+1+(left-dx)*4,w*4).CopyTo(cropped.AsSpan(y*(w*4+1)+1));
        return (w,h,cropped);
    }

    static (int,int,byte[]) Downsample(int width,int height,byte[] raw)
    {
        int longest = Math.Max(width,height);
        int Scale(int side) => Math.Max(1,(side*128+longest/2)/longest);
        int w = Scale(width), h = Scale(height);
        var output = new byte[(w*4+1)*h];
        // In units of 1/w by 1/h source pixels each destination box has
        // exactly width*height units of area, including fractional overlaps.
        static byte Average(long sum,long weight) => (byte)((sum+weight/2)/weight);
        for (int y=0;y<h;y++)
        for (int x=0;x<w;x++)
        {
            int left = x*width, top = y*height, right = left+width, bottom = top+height;
            long r = 0, g = 0, b = 0, alpha = 0;
            for (int sy=top/h;sy*h<bottom;sy++)
            {
                int dy = Math.Min(bottom,(sy+1)*h)-Math.Max(top,sy*h);
                for (int sx=left/w;sx*w<right;sx++)
                {
                    int dx = Math.Min(right,(sx+1)*w)-Math.Max(left,sx*w);
                    int i = sy*(width*4+1)+1+sx*4;
                    long weight = dx*dy*raw[i+3];
                    alpha += weight;
                    r += weight*raw[i];
                    g += weight*raw[i+1];
                    b += weight*raw[i+2];
                }
            }
            if (alpha==0) continue;
            int dest = y*(w*4+1)+1+x*4;
            output[dest] = Average(r,alpha);
            output[dest+1] = Average(g,alpha);
            output[dest+2] = Average(b,alpha);
            output[dest+3] = Average(alpha,width*height);
        }
        return (w,h,output);
    }

    static DecodedSiteIcon Encode(int width,int height,byte[] raw,bool isPng,bool cached)
    {
        if (!cached)
        {
            bool oversized = Math.Max(width,height)>MaxSide;
            (width,height,raw) = Trim(width,height,raw);
            if (oversized && Math.Max(width,height)>128)
                (width,height,raw) = Downsample(width,height,raw);
        }
        using var png = new MemoryStream();
        png.Write(Magic);
        void Write(ReadOnlySpan<byte> type,ReadOnlySpan<byte> data)
        {
            Span<byte> word = stackalloc byte[4];
            WriteInt32BigEndian(word,data.Length);
            png.Write(word);
            var start = (int)png.Position;
            png.Write(type);
            png.Write(data);
            WriteUInt32BigEndian(word,Crc(png.GetBuffer().AsSpan(start,4+data.Length)));
            png.Write(word);
        }
        var header = new byte[13];
        WriteInt32BigEndian(header,width);
        WriteInt32BigEndian(header.AsSpan(4),height);
        header[8] = 8;
        header[9] = 6;
        Write("IHDR"u8,header);
        using var compressed = new MemoryStream();
        using (var z = new ZLibStream(compressed,CompressionLevel.Fastest,true)) z.Write(raw);
        Write("IDAT"u8,compressed.ToArray());
        Write("IEND"u8,[]);
        if (png.Length>128*1024) throw new InvalidDataException();
        return new(png.ToArray(),width,height,isPng);
    }
}
