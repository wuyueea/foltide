type SiteIcon = {width:number, height:number, dark:boolean, light:boolean, fullBleed:boolean}
const cache = new Map<string,SiteIcon>()
const limit = 512

function linear(channel:number) {
  const n=channel/255
  return n<=.04045 ? n/12.92 : ((n+.055)/1.055)**2.4
}

// Keep in sync with the unpacked MV3 popup in apps/browser-extension/popup.js.
function analyzePixels(pixels:Uint8ClampedArray,w:number,h:number,width:number,height:number):SiteIcon {
  const side=Math.max(1,Math.floor(Math.min(w,h)/8))
  const corners=[0,0,0,0]
  let total=0, coverage=0, edge=0, edgeCount=0, tips=true
  for (let i=0;i<pixels.length;i+=4) {
    const alpha=pixels[i+3]/255
    const x=i/4%w, y=Math.floor(i/4/w)
    const dx=Math.min(x,w-1-x), dy=Math.min(y,h-1-y)
    if (!dx || !dy) { edge+=alpha; edgeCount++ }
    if (!dx && !dy && alpha<.9) tips=false
    if (x<side && y<side) corners[0]+=alpha
    if (x>=w-side && y<side) corners[1]+=alpha
    if (x<side && y>=h-side) corners[2]+=alpha
    if (x>=w-side && y>=h-side) corners[3]+=alpha
    if (!alpha) continue
    total+=alpha*(.2126*linear(pixels[i])+.7152*linear(pixels[i+1])+.0722*linear(pixels[i+2]))
    coverage+=alpha
  }
  // Sparse strokes need a little more contrast than a filled tile.
  const sparse=coverage/(w*h)<.6
  const luma=coverage ? total/coverage : .5
  // An opaque center alone would also catch circles and rounded badges.
  const fullBleed=tips && coverage>=.90*w*h && edge>=.95*edgeCount &&
    corners.every(sum=>sum>=.95*side*side)
  return {width,height,dark:luma<(sparse ? .14 : .10),light:luma>(sparse ? .68 : .76),fullBleed}
}

function sample(image:HTMLImageElement):SiteIcon {
  const width=image.naturalWidth, height=image.naturalHeight
  const canvas=document.createElement('canvas')
  const w=canvas.width=Math.min(width,64)
  const h=canvas.height=Math.min(height,64)
  const ctx=canvas.getContext('2d')
  if (!ctx || !w || !h) return {width,height,dark:false,light:false,fullBleed:false}
  ctx.drawImage(image,0,0,w,h)
  return analyzePixels(ctx.getImageData(0,0,w,h).data,w,h,width,height)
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
