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
export const catalog: { id:IconId, label:string, category:string, aliases:string }[] = [
  { id:'Folder', label:'文件夹', category:'常用', aliases:'目录 collection' },
  { id:'Star', label:'收藏', category:'常用', aliases:'星标 favorite' },
  { id:'Heart', label:'喜欢', category:'常用', aliases:'爱心' },
  { id:'Bookmark', label:'书签', category:'常用', aliases:'保存' },
  { id:'House', label:'主页', category:'常用', aliases:'首页 home' },
  { id:'Inbox', label:'收集箱', category:'常用', aliases:'稍后' },
  { id:'Tag', label:'标签', category:'常用', aliases:'标记' },
  { id:'Pin', label:'固定', category:'常用', aliases:'图钉' },
  { id:'Link', label:'链接', category:'常用', aliases:'网址 url' },
  { id:'Globe', label:'网络', category:'常用', aliases:'网站 web' },
  { id:'Layers', label:'图层', category:'常用', aliases:'素材' },
  { id:'Clock', label:'历史', category:'常用', aliases:'最近 时间' },
  { id:'CodeXml', label:'代码', category:'开发', aliases:'开发 编程 程序 developer programming coding' },
  { id:'Terminal', label:'终端', category:'开发', aliases:'命令行 shell cli' },
  { id:'GitBranch', label:'分支', category:'开发', aliases:'版本控制 仓库 github' },
  { id:'Braces', label:'接口', category:'开发', aliases:'编程 json api' },
  { id:'Bug', label:'调试', category:'开发', aliases:'缺陷 测试 debug' },
  { id:'Database', label:'数据库', category:'开发', aliases:'存储 sql' },
  { id:'Server', label:'服务器', category:'开发', aliases:'后端 主机' },
  { id:'Cloud', label:'云端', category:'开发', aliases:'网盘' },
  { id:'Container', label:'容器', category:'开发', aliases:'部署 docker' },
  { id:'FileCode', label:'源码', category:'开发', aliases:'脚本 编程' },
  { id:'Laptop', label:'笔记本', category:'开发', aliases:'电脑 设备' },
  { id:'Network', label:'网络', category:'开发', aliases:'拓扑 通信' },
  { id:'Sparkle', label:'灵感', category:'智能', aliases:'AI 人工智能 智能助手' },
  { id:'Bot', label:'机器人', category:'智能', aliases:'人工智能 AI 对话 chat artificial intelligence' },
  { id:'Brain', label:'智能', category:'智能', aliases:'人工智能 AI 模型 llm' },
  { id:'Cpu', label:'芯片', category:'智能', aliases:'算力 硬件 处理器' },
  { id:'WandSparkles', label:'生成', category:'智能', aliases:'AI 魔法 创作' },
  { id:'Workflow', label:'工作流', category:'智能', aliases:'自动化 agent' },
  { id:'CircuitBoard', label:'电路', category:'智能', aliases:'电子 硬件' },
  { id:'ScanLine', label:'扫描', category:'智能', aliases:'识别 ocr' },
  { id:'Languages', label:'翻译', category:'智能', aliases:'语言 外语' },
  { id:'MessageSquare', label:'聊天', category:'智能', aliases:'消息 对话' },
  { id:'AudioLines', label:'语音', category:'智能', aliases:'音频 合成' },
  { id:'Binary', label:'二进制', category:'智能', aliases:'算法 机器学习' },
  { id:'BookOpen', label:'阅读', category:'学习', aliases:'读书 书籍 教材 books reading' },
  { id:'GraduationCap', label:'学术', category:'学习', aliases:'论文 大学 教育 课程 academic' },
  { id:'FileText', label:'论文', category:'学习', aliases:'文献 文章 报告 paper pdf' },
  { id:'Microscope', label:'研究', category:'学习', aliases:'科研 学术 实验 research' },
  { id:'Library', label:'图书馆', category:'学习', aliases:'书籍 文献 藏书' },
  { id:'NotebookPen', label:'笔记', category:'学习', aliases:'学习 摘录 notes' },
  { id:'School', label:'学校', category:'学习', aliases:'校园 教育' },
  { id:'FlaskConical', label:'化学', category:'学习', aliases:'实验室 研究 lab' },
  { id:'Atom', label:'物理', category:'学习', aliases:'科学' },
  { id:'Telescope', label:'天文', category:'学习', aliases:'探索 观测' },
  { id:'Calculator', label:'数学', category:'学习', aliases:'计算' },
  { id:'ScrollText', label:'证书', category:'学习', aliases:'文档 档案' },
  { id:'ChartColumn', label:'柱状图', category:'数据', aliases:'数据 图表 统计 分析 bar data statistics' },
  { id:'ChartLine', label:'折线图', category:'数据', aliases:'趋势 数据 图表 analytics' },
  { id:'ChartPie', label:'饼图', category:'数据', aliases:'数据 图表' },
  { id:'ChartScatter', label:'散点图', category:'数据', aliases:'相关性 图表' },
  { id:'Table', label:'表格', category:'数据', aliases:'数据 excel' },
  { id:'Sheet', label:'工作表', category:'数据', aliases:'电子表格' },
  { id:'ListTree', label:'树状图', category:'数据', aliases:'层级' },
  { id:'Presentation', label:'演示', category:'数据', aliases:'幻灯片 ppt' },
  { id:'Gauge', label:'仪表盘', category:'数据', aliases:'监测 dashboard' },
  { id:'TrendingUp', label:'增长', category:'数据', aliases:'趋势 财经' },
  { id:'Sigma', label:'求和', category:'数据', aliases:'公式 统计' },
  { id:'ChartArea', label:'面积图', category:'数据', aliases:'数据 可视化' },
  { id:'Pencil', label:'绘图', category:'设计', aliases:'设计 画笔 编辑' },
  { id:'Image', label:'图片', category:'设计', aliases:'照片 图像 photos picture' },
  { id:'Camera', label:'相机', category:'设计', aliases:'摄影 照片 拍摄' },
  { id:'Images', label:'相册', category:'设计', aliases:'图片 素材 gallery' },
  { id:'Palette', label:'配色', category:'设计', aliases:'颜色 美术' },
  { id:'Brush', label:'画刷', category:'设计', aliases:'绘画 插画' },
  { id:'PenTool', label:'矢量', category:'设计', aliases:'路径 钢笔' },
  { id:'Type', label:'字体', category:'设计', aliases:'文字 排版 font' },
  { id:'Shapes', label:'图形', category:'设计', aliases:'几何 形状' },
  { id:'SwatchBook', label:'色卡', category:'设计', aliases:'样式' },
  { id:'LayoutGrid', label:'布局', category:'设计', aliases:'网格 界面 ui' },
  { id:'Crop', label:'裁剪', category:'设计', aliases:'尺寸' },
  { id:'MonitorPlay', label:'影音', category:'影音', aliases:'播放 视频 娱乐' },
  { id:'Film', label:'电影', category:'影音', aliases:'影片 放映' },
  { id:'Video', label:'录像', category:'影音', aliases:'摄像 视频' },
  { id:'Music', label:'音乐', category:'影音', aliases:'歌曲' },
  { id:'Headphones', label:'耳机', category:'影音', aliases:'听歌' },
  { id:'Mic', label:'麦克风', category:'影音', aliases:'录音' },
  { id:'Podcast', label:'播客', category:'影音', aliases:'电台' },
  { id:'Radio', label:'广播', category:'影音', aliases:'收音机' },
  { id:'Clapperboard', label:'剪辑', category:'影音', aliases:'影视' },
  { id:'Gamepad2', label:'游戏', category:'影音', aliases:'手柄' },
  { id:'Tv', label:'电视', category:'影音', aliases:'剧集 动漫' },
  { id:'Ticket', label:'票务', category:'影音', aliases:'演出' },
  { id:'Map', label:'地图', category:'出行', aliases:'旅行 地理 导航 gis' },
  { id:'MapPin', label:'位置', category:'出行', aliases:'地点 定位 地图 location gps' },
  { id:'Compass', label:'指南针', category:'出行', aliases:'导航 方向' },
  { id:'Route', label:'路线', category:'出行', aliases:'路径 行程' },
  { id:'Plane', label:'飞机', category:'出行', aliases:'航班 机票' },
  { id:'TrainFront', label:'火车', category:'出行', aliases:'高铁 铁路' },
  { id:'Car', label:'汽车', category:'出行', aliases:'驾驶' },
  { id:'Bike', label:'骑行', category:'出行', aliases:'自行车' },
  { id:'Ship', label:'轮船', category:'出行', aliases:'海运' },
  { id:'Mountain', label:'山峰', category:'出行', aliases:'户外 登山' },
  { id:'Tent', label:'露营', category:'出行', aliases:'营地' },
  { id:'Building2', label:'建筑', category:'出行', aliases:'城市 办公' },
  { id:'Zap', label:'效率', category:'效率', aliases:'系统 闪电 快捷' },
  { id:'Wrench', label:'工具', category:'效率', aliases:'维修 设置' },
  { id:'Settings', label:'配置', category:'效率', aliases:'系统 设置' },
  { id:'Calendar', label:'日历', category:'效率', aliases:'日期 计划' },
  { id:'ListChecks', label:'清单', category:'效率', aliases:'待办 任务 todo' },
  { id:'Timer', label:'计时', category:'效率', aliases:'专注 番茄' },
  { id:'Mail', label:'邮件', category:'效率', aliases:'邮箱 email' },
  { id:'Send', label:'发送', category:'效率', aliases:'分享' },
  { id:'Briefcase', label:'工作', category:'效率', aliases:'职业 办公' },
  { id:'Users', label:'团队', category:'效率', aliases:'社交 协作' },
  { id:'ShieldCheck', label:'安全', category:'效率', aliases:'防护 隐私' },
  { id:'Key', label:'钥匙', category:'效率', aliases:'密码 账号' },
  { id:'Leaf', label:'环境', category:'生活', aliases:'生态 绿色' },
  { id:'Trees', label:'森林', category:'生活', aliases:'自然 植物' },
  { id:'Droplets', label:'水质', category:'生活', aliases:'水滴 水文' },
  { id:'Sun', label:'阳光', category:'生活', aliases:'天气 日常' },
  { id:'Coffee', label:'咖啡', category:'生活', aliases:'休闲' },
  { id:'Utensils', label:'美食', category:'生活', aliases:'菜谱 餐饮' },
  { id:'ShoppingCart', label:'购物', category:'生活', aliases:'电商' },
  { id:'Wallet', label:'钱包', category:'生活', aliases:'记账 理财' },
  { id:'HeartPulse', label:'健康', category:'生活', aliases:'医疗' },
  { id:'Dumbbell', label:'运动', category:'生活', aliases:'健身' },
  { id:'Newspaper', label:'新闻', category:'生活', aliases:'资讯 周刊' },
  { id:'Gift', label:'礼物', category:'生活', aliases:'节日' },
]
export const categories = [...new Set(catalog.map(item => item.category))]

// The original catalog stays available to the lab and to older saved collections.
const libraryGroups:Record<string,[IconId,string][]> = {
  常用:[
    ['Folder','文件夹收藏'],['FolderOpen','打开资料'],['Star','星标重点'],['Heart','喜爱'],
    ['Bookmark','书签'],['Flag','旗帜计划'],['Lightbulb','灵感想法'],['Sparkles','精选灵感'],
    ['Pin','固定'],['Globe','全球网站'],['Library','图书馆书架'],['Box','工具箱'],
  ],
  创作:[
    ['Palette','设计调色盘'],['PenTool','钢笔矢量'],['Brush','绘画画笔'],['SwatchBook','颜色色卡'],
    ['Shapes','图形素材'],['Image','图片照片'],['Camera','相机摄影影像'],['Video','视频剪辑'],
    ['Film','电影影视'],['Music','音乐歌曲'],['Headphones','耳机播客'],['AudioLines','声音音频'],
  ],
  学习:[
    ['BookOpen','阅读书籍'],['NotebookPen','写作笔记'],['GraduationCap','学习课程'],['Languages','语言翻译'],
    ['Newspaper','新闻资讯'],['ScrollText','文章档案'],['Microscope','科研研究学校'],['Atom','科学实验'],
    ['Calculator','数学计算'],['Brain','思考知识'],['Pencil','铅笔编辑'],['Feather','羽毛文学'],
  ],
  技术:[
    ['CodeXml','编程代码开发'],['Terminal','命令终端'],['Database','数据库'],['Server','服务器'],
    ['Cloud','云端'],['HardDrive','硬盘存储'],['Cpu','硬件芯片'],['Bot','机器人人工智能 AI'],
    ['Bug','调试漏洞'],['Monitor','电脑桌面'],['Smartphone','手机移动'],['Wifi','网络连接'],
  ],
  工作:[
    ['BriefcaseBusiness','职业办公工作'],['ChartNoAxesCombined','图表趋势分析'],['CalendarDays','日历日程'],['Clock','时间时钟'],
    ['ClipboardList','任务清单'],['Mail','邮件文件'],['Users','团队成员'],['MessagesSquare','消息社交'],
    ['Presentation','演示汇报'],['Files','文档文件'],['Wrench','工具设置'],['Building2','公司建筑'],
  ],
  生活:[
    ['Map','地图旅行城市漫游'],['Compass','指南针导航'],['Plane','飞机出行'],['TrainFront','火车交通'],
    ['Mountain','山野徒步'],['TreePine','自然森林'],['Leaf','植物绿色'],['Coffee','咖啡休闲'],
    ['CookingPot','烹饪美食'],['ShoppingBag','购物礼物'],['Gamepad2','游戏娱乐'],['Bike','骑行运动'],
  ],
}
export const libraryCategories=[...Object.keys(libraryGroups),'全部']
export const iconWord=(id:IconId)=>id.replace(/([a-z])([A-Z0-9])/g,'$1-$2').toLowerCase()
const libraryCatalog=Object.entries(libraryGroups).flatMap(([category,items])=>items.map(([id,words])=>{
  const existing=catalog.find(item=>item.id===id)
  return {id,category,label:existing?.label ?? words,aliases:[words,existing?.aliases,iconWord(id)].join(' ')}
}))

export function findLibraryIcons(query:string,category:string,used:IconId[]) {
  if (normalize(query)) return findIcons(query,'',libraryCatalog)
  if (category==='全部') return libraryCatalog
  const choices=libraryCatalog.filter(icon=>icon.category===category)
  if (category!=='常用') return choices
  const ids=new Set([...used,...choices.map(icon=>icon.id)])
  return [...ids].flatMap(id=>libraryCatalog.find(icon=>icon.id===id) ?? catalog.find(icon=>icon.id===id) ?? [])
}

export function normalize(text: string) {
  return text.normalize('NFKC').trim().toLowerCase()
}

export function findIcons(query: string, category: string, source=catalog) {
  const words = normalize(query).split(/\s+/)
  return source.filter(item => {
    if (category && item.category !== category) return false
    const text = normalize([item.label,item.aliases,item.id,item.category].join(' '))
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

const librarySuggestions:[RegExp,IconId][]=[
  [/摄影|照片|相机|影像/,'Camera'], [/旅游|旅[行途]|地图|城市/,'Map'], [/画|设计|素材|配色/,'Palette'],
  [/学习|课程/,'GraduationCap'], [/阅读|写作|图书/,'BookOpen'], [/代码|编程|开发/,'CodeXml'],
  [/音乐|歌单/,'Music'], [/视频|电影/,'Film'], [/灵感|创意/,'Lightbulb'], [/工作|办公/,'BriefcaseBusiness'],
  [/游戏/,'Gamepad2'], [/购物/,'ShoppingBag'], [/美食/,'CookingPot'], [/工具/,'Wrench'], [/ai|人工智能/,'Bot'],
]
export function recommendLibraryIcon(name:string):IconId {
  return librarySuggestions.find(([pattern])=>pattern.test(normalize(name)))?.[1] ?? 'Folder'
}
