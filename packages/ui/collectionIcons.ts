import type { Locale } from './i18n'
import {
  Folder, Star, Heart, Bookmark, House, Inbox,
  FolderOpen, Flag, Lightbulb, Sparkles, Box, Feather, HardDrive, Monitor, Smartphone, Wifi,
  BriefcaseBusiness, ChartNoAxesCombined, CalendarDays, ClipboardList, MessagesSquare, Files, TreePine, CookingPot, ShoppingBag,
  Tag, Pin, Link, Globe, Layers, Clock,
  CodeXml, Terminal, GitBranch, Braces, Bug, Database,
  Server, Cloud, Container, FileCode, Laptop, Network,
  Sparkle, Bot, Brain, Cpu, WandSparkles, Workflow,
  CircuitBoard, ScanLine, Languages, MessageSquare, AudioLines, Binary,
  BookOpen, GraduationCap, FileText, Microscope, Library, NotebookPen,
  School, FlaskConical, Atom, Telescope, Calculator, ScrollText,
  ChartColumn, ChartLine, ChartPie, ChartScatter, Table, Sheet,
  ListTree, Presentation, Gauge, TrendingUp, Sigma, ChartArea,
  Pencil, Image, Camera, Images, Palette, Brush,
  PenTool, Type, Shapes, SwatchBook, LayoutGrid, Crop,
  MonitorPlay, Film, Video, Music, Headphones, Mic,
  Podcast, Radio, Clapperboard, Gamepad2, Tv, Ticket,
  Map, MapPin, Compass, Route, Plane, TrainFront,
  Car, Bike, Ship, Mountain, Tent, Building2,
  Zap, Wrench, Settings, Calendar, ListChecks, Timer,
  Mail, Send, Briefcase, Users, ShieldCheck, Key,
  Leaf, Trees, Droplets, Sun, Coffee, Utensils,
  ShoppingCart, Wallet, HeartPulse, Dumbbell, Newspaper, Gift,
} from 'lucide-react'

export const icons = {
  FolderOpen, Flag, Lightbulb, Sparkles, Box, Feather, HardDrive, Monitor, Smartphone, Wifi,
  BriefcaseBusiness, ChartNoAxesCombined, CalendarDays, ClipboardList, MessagesSquare, Files, TreePine, CookingPot, ShoppingBag,
  Folder, Star, Heart, Bookmark, House, Inbox,
  Tag, Pin, Link, Globe, Layers, Clock,
  CodeXml, Terminal, GitBranch, Braces, Bug, Database,
  Server, Cloud, Container, FileCode, Laptop, Network,
  Sparkle, Bot, Brain, Cpu, WandSparkles, Workflow,
  CircuitBoard, ScanLine, Languages, MessageSquare, AudioLines, Binary,
  BookOpen, GraduationCap, FileText, Microscope, Library, NotebookPen,
  School, FlaskConical, Atom, Telescope, Calculator, ScrollText,
  ChartColumn, ChartLine, ChartPie, ChartScatter, Table, Sheet,
  ListTree, Presentation, Gauge, TrendingUp, Sigma, ChartArea,
  Pencil, Image, Camera, Images, Palette, Brush,
  PenTool, Type, Shapes, SwatchBook, LayoutGrid, Crop,
  MonitorPlay, Film, Video, Music, Headphones, Mic,
  Podcast, Radio, Clapperboard, Gamepad2, Tv, Ticket,
  Map, MapPin, Compass, Route, Plane, TrainFront,
  Car, Bike, Ship, Mountain, Tent, Building2,
  Zap, Wrench, Settings, Calendar, ListChecks, Timer,
  Mail, Send, Briefcase, Users, ShieldCheck, Key,
  Leaf, Trees, Droplets, Sun, Coffee, Utensils,
  ShoppingCart, Wallet, HeartPulse, Dumbbell, Newspaper, Gift,
}
export type IconId = keyof typeof icons

export const categoryNames={
  common:{'zh-CN':'常用',en:'Common'},
  development:{'zh-CN':'开发',en:'Development'},
  ai:{'zh-CN':'智能',en:'AI'},
  study:{'zh-CN':'学习',en:'Study'},
  data:{'zh-CN':'数据',en:'Data'},
  design:{'zh-CN':'设计',en:'Design'},
  media:{'zh-CN':'影音',en:'Media'},
  travel:{'zh-CN':'出行',en:'Travel'},
  productivity:{'zh-CN':'效率',en:'Productivity'},
  life:{'zh-CN':'生活',en:'Life'},
  creative:{'zh-CN':'创作',en:'Creative'},
  tech:{'zh-CN':'技术',en:'Tech'},
  work:{'zh-CN':'工作',en:'Work'},
  all:{'zh-CN':'全部',en:'All'},
} satisfies Record<string,Record<Locale,string>>
type Category = keyof typeof categoryNames
type Icon = { id:IconId, label:string, labelEn:string, category:Category, aliases:string }

// Older libraries can contain icons outside the current 72. Keep their original
// labels for the Chinese picker, and search both languages regardless of locale.
function entry(id:IconId,category:Category,label:string,labelEn:string,aliases:string):Icon {
  return {id,category,label,labelEn,aliases}
}
export const catalog:Icon[] = [
  entry('Folder','common','文件夹','Folder','目录 collection directory files'),
  entry('Star','common','收藏','Favorite','星标 favorite star favourite saved featured'),
  entry('Heart','common','喜欢','Heart','爱心 love likes favorites'),
  entry('Bookmark','common','书签','Bookmark','保存 save reading list'),
  entry('House','common','主页','Home','首页 home house homepage'),
  entry('Inbox','common','收集箱','Inbox','稍后 later queue'),
  entry('Tag','common','标签','Tag','标记 mark label'),
  entry('Pin','common','固定','Pin','图钉 pinned thumbtack'),
  entry('Link','common','链接','Link','网址 url address'),
  entry('Globe','common','网络','Globe','网站 web website world internet'),
  entry('Layers','common','图层','Layers','素材 assets'),
  entry('Clock','common','历史','Clock','最近 时间 history recent time'),
  entry('CodeXml','development','代码','Code','开发 编程 程序 developer programming coding development software'),
  entry('Terminal','development','终端','Terminal','命令行 shell cli command line console'),
  entry('GitBranch','development','分支','Branch','版本控制 仓库 github version control repository'),
  entry('Braces','development','接口','API','编程 json api programming interface'),
  entry('Bug','development','调试','Bug','缺陷 测试 debug testing fix'),
  entry('Database','development','数据库','Database','存储 sql data storage'),
  entry('Server','development','服务器','Server','后端 主机 hosting backend'),
  entry('Cloud','development','云端','Cloud','网盘 storage drive'),
  entry('Container','development','容器','Container','部署 docker deploy'),
  entry('FileCode','development','源码','Source code','脚本 编程 script programming'),
  entry('Laptop','development','笔记本','Laptop','电脑 设备 computer device'),
  entry('Network','development','网络','Network','拓扑 通信 topology communication'),
  entry('Sparkle','ai','灵感','Inspiration','AI 人工智能 智能助手 assistant'),
  entry('Bot','ai','机器人','Robot','人工智能 AI 对话 chat artificial intelligence bot assistant'),
  entry('Brain','ai','智能','Brain','人工智能 AI 模型 llm knowledge mind thoughts artificial intelligence model'),
  entry('Cpu','ai','芯片','Processor','算力 硬件 处理器 computing hardware chip cpu'),
  entry('WandSparkles','ai','生成','Generate','AI 魔法 创作 magic creation'),
  entry('Workflow','ai','工作流','Workflow','自动化 agent automation'),
  entry('CircuitBoard','ai','电路','Circuit','电子 硬件 electronics hardware'),
  entry('ScanLine','ai','扫描','Scan','识别 ocr recognition'),
  entry('Languages','ai','翻译','Translation','语言 外语 language translate'),
  entry('MessageSquare','ai','聊天','Chat','消息 对话 message conversation'),
  entry('AudioLines','ai','语音','Audio','音频 合成 voice sound speech synthesis'),
  entry('Binary','ai','二进制','Binary','算法 机器学习 algorithms machine learning'),
  entry('BookOpen','study','阅读','Reading','读书 书籍 教材 books reading textbook literature'),
  entry('GraduationCap','study','学术','Education','论文 大学 教育 课程 academic university school study learning courses'),
  entry('FileText','study','论文','Paper','文献 文章 报告 paper pdf article report'),
  entry('Microscope','study','研究','Research','科研 学术 实验 research academic experiment lab science'),
  entry('Library','study','图书馆','Library','书籍 文献 藏书 bookshelf books literature'),
  entry('NotebookPen','study','笔记','Notes','学习 摘录 notes study writing notebook quotes'),
  entry('School','study','学校','School','校园 教育 education campus'),
  entry('FlaskConical','study','化学','Chemistry','实验室 研究 lab research'),
  entry('Atom','study','物理','Science','科学 physics experiment'),
  entry('Telescope','study','天文','Astronomy','探索 观测 exploration observation'),
  entry('Calculator','study','数学','Calculator','计算 math calculation'),
  entry('ScrollText','study','证书','Documents','文档 档案 article certificate archive'),
  entry('ChartColumn','data','柱状图','Bar chart','数据 图表 统计 分析 bar data statistics analysis'),
  entry('ChartLine','data','折线图','Line chart','趋势 数据 图表 analytics trends data'),
  entry('ChartPie','data','饼图','Pie chart','数据 图表 data'),
  entry('ChartScatter','data','散点图','Scatter plot','相关性 图表 data correlation chart'),
  entry('Table','data','表格','Table','数据 excel data'),
  entry('Sheet','data','工作表','Worksheet','电子表格 spreadsheet'),
  entry('ListTree','data','树状图','Tree diagram','层级 hierarchy'),
  entry('Presentation','data','演示','Presentation','幻灯片 ppt slides report'),
  entry('Gauge','data','仪表盘','Dashboard','监测 dashboard monitoring'),
  entry('TrendingUp','data','增长','Growth','趋势 财经 trend finance'),
  entry('Sigma','data','求和','Sum','公式 统计 formula statistics'),
  entry('ChartArea','data','面积图','Area chart','数据 可视化 data visualization'),
  entry('Pencil','design','绘图','Pencil','设计 画笔 编辑 drawing design edit'),
  entry('Image','design','图片','Image','照片 图像 photos picture assets'),
  entry('Camera','design','相机','Camera','摄影 照片 拍摄 photo photography pictures shooting'),
  entry('Images','design','相册','Album','图片 素材 gallery pictures'),
  entry('Palette','design','配色','Palette','颜色 美术 design art color colour'),
  entry('Brush','design','画刷','Brush','绘画 插画 painting drawing illustration'),
  entry('PenTool','design','矢量','Pen tool','路径 钢笔 vector path'),
  entry('Type','design','字体','Typography','文字 排版 font text'),
  entry('Shapes','design','图形','Shapes','几何 形状 geometry assets'),
  entry('SwatchBook','design','色卡','Swatches','样式 style color colour'),
  entry('LayoutGrid','design','布局','Layout','网格 界面 ui grid interface'),
  entry('Crop','design','裁剪','Crop','尺寸 resize dimensions'),
  entry('MonitorPlay','media','影音','Media','播放 视频 娱乐 play video entertainment'),
  entry('Film','media','电影','Film','影片 放映 movies cinema video'),
  entry('Video','media','录像','Video','摄像 视频 recording editing'),
  entry('Music','media','音乐','Music','歌曲 songs playlist'),
  entry('Headphones','media','耳机','Headphones','听歌 listening podcast'),
  entry('Mic','media','麦克风','Microphone','录音 recording'),
  entry('Podcast','media','播客','Podcast','电台 radio'),
  entry('Radio','media','广播','Radio','收音机 broadcast'),
  entry('Clapperboard','media','剪辑','Editing','影视 film cinema'),
  entry('Gamepad2','media','游戏','Games','手柄 gaming gamepad controller entertainment'),
  entry('Tv','media','电视','Television','剧集 动漫 series anime tv'),
  entry('Ticket','media','票务','Tickets','演出 shows'),
  entry('Map','travel','地图','Map','旅行 地理 导航 gis travel city geography navigation trip'),
  entry('MapPin','travel','位置','Location','地点 定位 地图 location gps map'),
  entry('Compass','travel','指南针','Compass','导航 方向 navigation direction'),
  entry('Route','travel','路线','Route','路径 行程 path itinerary'),
  entry('Plane','travel','飞机','Plane','航班 机票 flight airline airport travel'),
  entry('TrainFront','travel','火车','Train','高铁 铁路 railway transport transit'),
  entry('Car','travel','汽车','Car','驾驶 driving'),
  entry('Bike','travel','骑行','Bike','自行车 cycling bicycle sports'),
  entry('Ship','travel','轮船','Ship','海运 shipping'),
  entry('Mountain','travel','山峰','Mountain','户外 登山 outdoors climbing hiking'),
  entry('Tent','travel','露营','Camping','营地 campsite'),
  entry('Building2','travel','建筑','Building','城市 办公 city office company architecture'),
  entry('Zap','productivity','效率','Productivity','系统 闪电 快捷 system lightning shortcut'),
  entry('Wrench','productivity','工具','Tools','维修 设置 repair settings'),
  entry('Settings','productivity','配置','Settings','系统 设置 system configuration'),
  entry('Calendar','productivity','日历','Calendar','日期 计划 date plan'),
  entry('ListChecks','productivity','清单','Checklist','待办 任务 todo tasks'),
  entry('Timer','productivity','计时','Timer','专注 番茄 focus pomodoro'),
  entry('Mail','productivity','邮件','Mail','邮箱 email inbox messages'),
  entry('Send','productivity','发送','Send','分享 share'),
  entry('Briefcase','productivity','工作','Work','职业 办公 career office'),
  entry('Users','productivity','团队','Team','社交 协作 people social collaboration members'),
  entry('ShieldCheck','productivity','安全','Security','防护 隐私 protection privacy'),
  entry('Key','productivity','钥匙','Key','密码 账号 password account'),
  entry('Leaf','life','环境','Leaf','生态 绿色 environment ecology green plants'),
  entry('Trees','life','森林','Forest','自然 植物 nature plants'),
  entry('Droplets','life','水质','Water','水滴 水文 drops hydrology'),
  entry('Sun','life','阳光','Sunlight','天气 日常 weather daily sunshine'),
  entry('Coffee','life','咖啡','Coffee','休闲 leisure break'),
  entry('Utensils','life','美食','Food','菜谱 餐饮 recipe dining'),
  entry('ShoppingCart','life','购物','Shopping','电商 ecommerce'),
  entry('Wallet','life','钱包','Wallet','记账 理财 budget finance'),
  entry('HeartPulse','life','健康','Health','医疗 medicine'),
  entry('Dumbbell','life','运动','Fitness','健身 exercise sports'),
  entry('Newspaper','life','新闻','News','资讯 周刊 weekly articles'),
  entry('Gift','life','礼物','Gift','节日 holiday'),
]
export const categories = [...new Set(catalog.map(item => item.category))]

function reuse(id:IconId,category:Category,words:string):Icon {
  const item=catalog.find(item=>item.id===id)!
  return {...item,category,aliases:words+' '+item.aliases}
}
const libraryCatalog:Icon[]=[
  reuse('Folder','common','文件夹收藏'),
  entry('FolderOpen','common','打开资料','Open folder','browse files documents directory'),
  reuse('Star','common','星标重点'),
  reuse('Heart','common','喜爱'),
  reuse('Bookmark','common','书签'),
  entry('Flag','common','旗帜计划','Flag','plans goals milestones'),
  entry('Lightbulb','common','灵感想法','Idea','inspiration creativity light bulb'),
  entry('Sparkles','common','精选灵感','Highlights','inspiration featured sparkles'),
  reuse('Pin','common','固定'),
  reuse('Globe','common','全球网站'),
  reuse('Library','common','图书馆书架'),
  entry('Box','common','工具箱','Box','toolbox kit storage'),
  reuse('Palette','creative','设计调色盘'),
  reuse('PenTool','creative','钢笔矢量'),
  reuse('Brush','creative','绘画画笔'),
  reuse('SwatchBook','creative','颜色色卡'),
  reuse('Shapes','creative','图形素材'),
  reuse('Image','creative','图片照片'),
  reuse('Camera','creative','相机摄影影像'),
  reuse('Video','creative','视频剪辑'),
  reuse('Film','creative','电影影视'),
  reuse('Music','creative','音乐歌曲'),
  reuse('Headphones','creative','耳机播客'),
  reuse('AudioLines','creative','声音音频'),
  reuse('BookOpen','study','阅读书籍'),
  reuse('NotebookPen','study','写作笔记'),
  reuse('GraduationCap','study','学习课程'),
  reuse('Languages','study','语言翻译'),
  reuse('Newspaper','study','新闻资讯'),
  reuse('ScrollText','study','文章档案'),
  reuse('Microscope','study','科研研究学校'),
  reuse('Atom','study','科学实验'),
  reuse('Calculator','study','数学计算'),
  reuse('Brain','study','思考知识'),
  reuse('Pencil','study','铅笔编辑'),
  entry('Feather','study','羽毛文学','Feather','literature writing'),
  reuse('CodeXml','tech','编程代码开发'),
  reuse('Terminal','tech','命令终端'),
  reuse('Database','tech','数据库'),
  reuse('Server','tech','服务器'),
  reuse('Cloud','tech','云端'),
  entry('HardDrive','tech','硬盘存储','Hard drive','storage disk'),
  reuse('Cpu','tech','硬件芯片'),
  reuse('Bot','tech','机器人人工智能 AI'),
  reuse('Bug','tech','调试漏洞'),
  entry('Monitor','tech','电脑桌面','Monitor','computer display desktop screen'),
  entry('Smartphone','tech','手机移动','Smartphone','mobile phone'),
  entry('Wifi','tech','网络连接','Wi-Fi','network connection internet'),
  entry('BriefcaseBusiness','work','职业办公工作','Briefcase','business office work career'),
  entry('ChartNoAxesCombined','work','图表趋势分析','Chart','trends analysis data statistics analytics'),
  entry('CalendarDays','work','日历日程','Calendar','schedule events dates'),
  reuse('Clock','work','时间时钟'),
  entry('ClipboardList','work','任务清单','Checklist','tasks todo list'),
  reuse('Mail','work','邮件文件'),
  reuse('Users','work','团队成员'),
  entry('MessagesSquare','work','消息社交','Messages','chat social conversation'),
  reuse('Presentation','work','演示汇报'),
  entry('Files','work','文档文件','Files','documents papers'),
  reuse('Wrench','work','工具设置'),
  reuse('Building2','work','公司建筑'),
  reuse('Map','life','地图旅行城市漫游'),
  reuse('Compass','life','指南针导航'),
  reuse('Plane','life','飞机出行'),
  reuse('TrainFront','life','火车交通'),
  reuse('Mountain','life','山野徒步'),
  entry('TreePine','life','自然森林','Tree','nature forest woods pine'),
  reuse('Leaf','life','植物绿色'),
  reuse('Coffee','life','咖啡休闲'),
  entry('CookingPot','life','烹饪美食','Cooking','food recipes kitchen dining'),
  entry('ShoppingBag','life','购物礼物','Shopping','gifts store bag'),
  reuse('Gamepad2','life','游戏娱乐'),
  reuse('Bike','life','骑行运动'),
]
export const libraryCategories:Category[]=[...new Set(libraryCatalog.map(item=>item.category)),'all']
export const iconWord=(id:IconId)=>id.replace(/([a-z])([A-Z0-9])/g,'$1-$2').toLowerCase()

function categoryKey(value:string) {
  return (Object.keys(categoryNames) as Category[]).find(key=>
    key===value || categoryNames[key]['zh-CN']===value || categoryNames[key].en===value)
}

export function findLibraryIcons(query:string,category:string,used:IconId[]) {
  if (normalize(query)) return findIcons(query,'',libraryCatalog)
  const key=categoryKey(category)
  if (key==='all') return libraryCatalog
  const choices=libraryCatalog.filter(icon=>icon.category===key)
  if (key!=='common') return choices
  const ids=new Set([...used,...choices.map(icon=>icon.id)])
  return [...ids].flatMap(id=>libraryCatalog.find(icon=>icon.id===id) ?? catalog.find(icon=>icon.id===id) ?? [])
}

export function normalize(text: string) {
  return text.normalize('NFKC').trim().toLowerCase()
}

export function findIcons(query: string, category: string, source=catalog) {
  const words = normalize(query).split(/\s+/)
  const key=categoryKey(category)
  return source.filter(item => {
    if (category && item.category !== key) return false
    const text = normalize([item.label,item.labelEn,item.aliases,item.id,iconWord(item.id),...Object.values(categoryNames[item.category])].join(' '))
    return words.every(word => word === 'ai' ? text.split(' ').includes(word) : text.includes(word))
  })
}

const suggestions: [RegExp, IconId][] = [
  [/开发|代码|编程|code|programming|devtool/, 'CodeXml'],
  [/人工智能|智能助手|\bai\b|大模型|llm/, 'Bot'],
  [/论文|文献|paper/, 'FileText'], [/研究|科研|学术|research/, 'Microscope'],
  [/书籍|阅读|读书|book/, 'BookOpen'], [/数据|图表|统计|data|chart/, 'ChartColumn'],
  [/地图|位置|旅行|map/, 'Map'], [/图片|照片|摄影|photo|image/, 'Image'],
  [/设计|配色|design/, 'Palette'], [/效率|系统|工具/, 'Zap'], [/电影|视频|影音/, 'MonitorPlay'],
  [/音乐|music/, 'Music'], [/学习|课程/, 'GraduationCap'], [/笔记|note/, 'NotebookPen'],
]
export function recommend(name: string): IconId {
  return suggestions.find(([pattern]) => pattern.test(normalize(name)))?.[1] ?? 'Folder'
}

// Resolve broad interests first, then use specific bilingual labels and aliases.
const librarySuggestions:[RegExp,IconId][]=[
  [/摄影|照片|相机|影像|photo|camera/,'Camera'],
  [/旅游|旅[行途]|地图|城市|travel|trip|vacation|\bmaps?\b|cities|city/,'Map'],
  [/画|设计|素材|配色|design|palette|\bart\b|colou?r/,'Palette'],
  [/学习|课程|study|learning|education|course/,'GraduationCap'],
  [/阅读|写作|图书|reading|writing|\bbooks?\b/,'BookOpen'],
  [/代码|编程|开发|code|coding|programming|develop/,'CodeXml'],
  [/音乐|歌单|music|playlist/,'Music'],
  [/视频|电影|video|movie|film/,'Film'],
  [/灵感|创意|inspiration|ideas?|creative/,'Lightbulb'],
  [/工作|办公|\bwork\b|office|business/,'BriefcaseBusiness'],
  [/游戏|gaming|games?/,'Gamepad2'],
  [/购物|shopping/,'ShoppingBag'],
  [/美食|food|cooking|recipe/,'CookingPot'],
  [/工具|tools?/,'Wrench'],
  [/人工智能|\bai\b|artificial intelligence|\bllms?\b/,'Bot'],
]
export function recommendLibraryIcon(name:string):IconId {
  const text=normalize(name)
  if (!text) return 'Folder'
  const suggestion=librarySuggestions.find(([pattern])=>pattern.test(text))
  if (suggestion) return suggestion[1]
  const exact=libraryCatalog.find(item=>normalize(item.labelEn)===text || item.label===text)
  if (exact) return exact.id
  const matches=findLibraryIcons(text,'all',[])
  return matches.length===1 ? matches[0].id : 'Folder'
}
