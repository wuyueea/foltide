type SiteIcon = {width:number, height:number, dark:boolean, light:boolean}
const cache = new Map<string,SiteIcon>()
const limit = 512

function linear(channel:number) {
  const n=channel/255
  return n<=.04045 ? n/12.92 : ((n+.055)/1.055)**2.4
}

function sample(image:HTMLImageElement):SiteIcon {
  const width=image.naturalWidth, height=image.naturalHeight
  const canvas=document.createElement('canvas')
  const w=canvas.width=Math.min(width,64)
  const h=canvas.height=Math.min(height,64)
  const ctx=canvas.getContext('2d')
  if (!ctx || !w || !h) return {width,height,dark:false,light:false}
  ctx.drawImage(image,0,0,w,h)
  const pixels=ctx.getImageData(0,0,w,h).data
  let total=0, coverage=0
  for (let i=0;i<pixels.length;i+=4) {
    const alpha=pixels[i+3]/255
    if (!alpha) continue
    total+=alpha*(.2126*linear(pixels[i])+.7152*linear(pixels[i+1])+.0722*linear(pixels[i+2]))
    coverage+=alpha
  }
  // Sparse strokes need a little more contrast than a filled tile.
  const sparse=coverage/(w*h)<.6
  const luma=coverage ? total/coverage : .5
  return {width,height,dark:luma<(sparse ? .14 : .10),light:luma>(sparse ? .68 : .76)}
}

// The confirmed PNG data URL changes when the user updates an icon.
export function analyzeSiteIcon(image:HTMLImageElement,src:string) {
  const cached=cache.get(src)
  if (cached) return cached
  const result=sample(image)
  if (cache.size>=limit) cache.delete(cache.keys().next().value!)
  cache.set(src,result)
  return result
}
