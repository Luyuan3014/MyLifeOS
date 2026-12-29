import {useEffect, useRef, useState} from "react"
import {createRoot} from "react-dom/client"
import {Activity, ArrowRight, BookOpen, BriefcaseBusiness, Compass, Disc3, FilePenLine,
  FolderOpen, History, Layers, ListChecks, Palette, Plus, Search, Sparkles, SquarePen, Sun, Target, Users, X} from "lucide-react"
import jura from "@fontsource-variable/jura/files/jura-latin-wght-normal.woff2"
import geist from "@fontsource-variable/geist-mono/files/geist-mono-latin-wght-normal.woff2"
import {PageHeader, PageShell, TabBar} from "./pulse/chrome"
import {Section, SectionHead, Capsule, SegmentBar, Legend, Dot} from "./pulse/marks"
import {HaloDial, Radial, DialLabel, arc} from "./pulse/HaloDial"
import {bridge, type SaveValues, type SnapshotRecord} from "./bridge"
import {AchievementsPage, AchievementEditor, seedForEdit, seedForNew, type AchFormSeed} from "./achievements"

for (const [name, url] of [["Jura", jura], ["Geist Mono", geist]])
  document.fonts.add(new FontFace(name, "url("+url+")", {weight:"300 700"}))

const kinds = {
  经历:[BookOpen,"var(--series-6)"], 人物:[Users,"var(--series-5)"], 项目:[Layers,"var(--series-2)"],
  求职:[BriefcaseBusiness,"var(--series-4)"], 判断:[Sparkles,"var(--series-1)"],
  目标:[Target,"var(--series-3)"], 决策:[Compass,"var(--series-8)"]
}
const day = (date:Date) => date.toLocaleDateString("zh-CN",{year:"numeric",month:"long",day:"numeric",weekday:"long"})
const time = (date:Date) => date.toTimeString().slice(0,5)
const heading = r => r.body.trim().split("\n")[0]
const status = r => r.review ? "待复核" : r.state
const warning = "var(--series-4)"

function Editor({original,book,rows,all,cancel,saved}) {
  const dialog=useRef(null)
  const [kind,change]=useState(original.kind || "经历")
  const [error,fail]=useState("")
  const [busy,setBusy]=useState(false)
  const [dirty,touch]=useState(false)
  useEffect(()=>{dialog.current.showModal()},[])
  const close=()=>{if (!busy && (!dirty || confirm("放弃未保存的修改？"))) cancel()}
  const options=rows.filter(r=>r.uid!==original.uid)
  for(const key of original.links || []) if(!book.latest.includes(key)) options.push(all[key])
  async function submit(e) {
    e.preventDefault()
    const form=new FormData(e.currentTarget)
    const values: SaveValues={kind, when:String(form.get("when") ?? ""),state:String(form.get("state") ?? ""),body:String(form.get("body") ?? ""),links:form.getAll("refs").map(String)}
    setBusy(true)
    try {
      const result=await bridge.save(values,original.key||null)
      if ("error" in result) fail(result.error)
      else saved(result)
    } catch {fail("无法确认保存结果，请保留正文并检查档案。")}
    finally {setBusy(false)}
  }
  return <dialog ref={dialog} className="glass-raised rounded-xl w-[680px] p-6" aria-label="记录编辑"
    onCancel={e=>{e.preventDefault();close()}}>
    <form onSubmit={submit} onChange={()=>touch(true)} className="flex flex-col gap-5">
      <SectionHead icon={SquarePen} accent="var(--hand)" title={original.key?"修订记录 · 保留旧版":"新记录"}
        actions={<button type="button" aria-label="关闭" onClick={close}><X size={18}/></button>}/>
      <div className="flex gap-3 text-sm">
        <label>类型<select className="mt-1 block" value={kind} disabled={!!original.key} onChange={e=>change(e.target.value)}>
          {book.kinds.map(k=><option key={k}>{k}</option>)}</select></label>
        <label className="flex-1">发生时间<input name="when" className="block w-full mt-1" placeholder="可留空，也可写「小学时」" defaultValue={original.when}/></label>
        {kind==="判断" && <label>状态<select className="block mt-1" name="state" defaultValue={original.state}>
          {book.states.map(s=><option key={s}>{s}</option>)}</select></label>}
      </div>
      <label className="text-sm">正文<textarea autoFocus required name="body" rows={6} defaultValue={original.body}
        placeholder="写下想记住的事…" className="mt-1 block w-full text-base"/></label>
      {(options.length>0 || kind==="判断") && <fieldset>
        <legend className="text-sm mb-2">关联记录{kind==="判断"?" · 至少选择一条经历作为依据":" · 可多选"}</legend>
        <div className="max-h-[18vh] overflow-auto">
          {!options.length && <span className="text-ash">请先保存一条经历。</span>}
          {options.map(r=><label key={r.key} className="flex items-center gap-3 text-sm py-1.5 cursor-pointer">
            <input type="checkbox" name="refs" value={r.key} defaultChecked={original.links?.includes(r.key)}/>
            <span style={{color:kinds[r.kind][1]}} className="shrink-0">{r.kind}{book.latest.includes(r.key)?"":" · 旧版"}</span>
            <span className="truncate">{heading(r)}</span><span className="ml-auto shrink-0 text-xs text-ash">{r.created.slice(0,10)} · v{r.version}</span>
          </label>)}
        </div>
      </fieldset>}
      {error && <p role="alert" className="text-flare">{error}</p>}
      <div className="flex justify-end gap-3">
        <button type="button" className="action" onClick={close}>取消</button>
        <button className="action primary" disabled={busy}>保存</button>
      </div>
    </form>
  </dialog>
}

function App() {
  const [now,tick]=useState(new Date())
  const [book,load]=useState(null)
  const [tab,go]=useState("今日")
  const [initial,pick]=useState(null)
  const [draft,edit]=useState(null)
  const [achSeed,setAchSeed]=useState<AchFormSeed|null>(null)
  const [error,fail]=useState("")
  const [busy,busySet]=useState(false)
  const [ready,enable]=useState(bridge.available)
  useEffect(()=>{
    const timer=setInterval(()=>tick(new Date()),10000)
    if(bridge.available) enable(true)
    return ()=>clearInterval(timer)
  },[])
  async function choose() {
    busySet(true);fail("")
    try {
      const result=await bridge.choose()
      if(result && "error" in result) fail(result.error)
      else if(result) {load(result);view("今日")}
    } catch {fail("未能打开本地目录，请重新选择。")}
    finally {busySet(false)}
  }
  function view(page,key=null) {go(page);pick(key)}
  const select=key=>view("全部",key)
  const all=Object.fromEntries((book?.records||[]).map(r=>[r.key,r]))
  const rows=(book?.latest||[]).map(k=>all[k])
  const parts=(book?.kinds||[]).map(k=>({key:k,label:k,color:kinds[k][1],value:rows.filter(r=>r.kind===k).length}))
  return <div className={book?"":"welcome min-h-screen"}>
    <header className="bar">
      <div className="flex flex-wrap gap-x-5 gap-y-4 items-center max-w-[1680px] mx-auto px-8 py-5">
        <div className="flex items-center gap-3 text-[23px]">
          <Activity color="var(--hand)" size={24}/><strong>MyLifeOS</strong>
          <span className="text-ash font-light border-l pl-3">Pulse</span>
        </div>
        <div className="ml-auto flex items-center gap-4">
          <label className="flex items-center gap-2 text-ash"><Palette size={16}/>
            <select aria-label="主题" className="font-mono text-xs py-1.5" onChange={e=>document.documentElement.dataset.theme=e.target.value}>
              <option value="halo">Halo</option><option value="avionics">Avionics</option><option value="tokyo-night">Tokyo Night</option>
            </select>
          </label>
          {book && <button className="action max-w-52" title="切换档案目录" disabled={busy} onClick={choose}>
            <FolderOpen size={16}/><span className="truncate">{book.folder}</span></button>}
        </div>
        {book && <TabBar className="w-full border-b-0" active={tab} onChange={k=>view(k)}
          tabs={[{id:"今日",label:"今日",icon:Sun},{id:"全部",label:"全部档案",icon:BookOpen,hint:rows.length},
            {id:"成果",label:"经历成果",icon:BriefcaseBusiness,hint:(book.achievements||[]).length},
            ...parts.map(p=>({id:p.key,label:p.label,icon:kinds[p.key][0],hint:p.value}))]}/>}
      </div>
    </header>
    {error && <div role="alert" className="px-8 pt-4 text-flare break-all">{error}</div>}
    {book ? <PageShell>
      {tab==="今日"?<Today {...{now,rows,parts,edit,view,select}}/>:
        tab==="成果"?<AchievementsPage book={book} all={all} select={select}
          onNew={key=>setAchSeed(seedForNew(key,all))} onEdit={a=>setAchSeed(seedForEdit(a))}/>:
        <Library key={tab+initial} {...{rows,all,initial,edit,select}} filter={tab} startAchievement={key=>setAchSeed(seedForNew(key,all))}/>}
    </PageShell> :
      <main className="landing">
        <div>
          <Capsule color="var(--series-6)"><Dot color="var(--series-6)" glow/> 本地档案</Capsule>
          <h1 className="mt-6 mb-5 text-[44px] tracking-tight">打开我的档案</h1>
          <p className="text-ash leading-8">选择已有档案继续记录。首次使用时，选择一个空文件夹，在确认后建立档案。</p>
          <button className="action primary mt-9 px-6 py-3" disabled={!ready || busy} onClick={choose}>
            <FolderOpen size={18}/>{busy?"正在选择…":"选择档案文件夹"}<ArrowRight size={16}/></button>
          <p className="text-sm text-pewter mt-4">Markdown 明文保存 · 请将档案放在软件目录之外</p>
        </div>
        <Clock now={now}/>
      </main>}
    {draft && <Editor original={draft} {...{book,rows,all}} cancel={()=>edit(null)}
      saved={result=>{load(result);edit(null);select(result.selected)}}/>}
    {achSeed && <AchievementEditor seed={achSeed} book={book} all={all} cancel={()=>setAchSeed(null)}
      saved={result=>{load(result);setAchSeed(null)}}/>}
  </div>
}

function Clock({now}) {
  const angle = (now.getHours()%12 + now.getMinutes()/60)*30
  return <div className="orbit">
    <HaloDial label={"本地时间 "+time(now)} value={time(now)} caption={day(now)} sub="LOCAL TIME">
      {Array.from({length:120},(_,i)=><Radial key={i} phi={i*3} r0={i%10?154:147} r1={i%10?159:167}
        opacity={i%10?.55:1} stroke={i%10?"var(--slate)":"var(--halo)"} width={i%10?1:2}/>)}
      {[12,3,6,9].map(n=><DialLabel key={n} phi={n*30} r={193} mono>{String(n).padStart(2,"0")}</DialLabel>)}
      {["var(--series-6)","var(--series-2)","var(--series-5)","var(--series-4)"].map((color,i)=>
        <path key={i} d={arc(173,i*90+3,i*90+87)} fill="none" stroke={color} strokeWidth={4} opacity=".85"/>)}
      <path d={arc(135,0,angle)} fill="none" stroke="var(--hand)" strokeWidth={6}/>
      <Radial phi={angle} r0={101} r1={183} stroke="var(--hand)" width={3}/>
    </HaloDial>
  </div>
}

function Row({record:r,select,active=false}) {
  return <button className="row" aria-current={active} onClick={()=>select(r.key)}>
    <span className="flex items-center gap-2 text-xs text-ash">
      <Dot color={kinds[r.kind][1]} glow/>{r.kind}
      {status(r) && <span style={{color:r.review?warning:"var(--pewter)"}}>{status(r)}</span>}
      <span className="ml-auto font-mono truncate">{r.created.slice(0,10)}</span>
    </span>
    <span className="block truncate text-[15px] mt-1">{heading(r)}</span>
  </button>
}

function Today({now,rows,parts,edit,view,select}) {
  const review = rows.filter(r=>r.review || r.state==="待确认")
  const today = rows.filter(r=>new Date(r.created).toDateString()===now.toDateString())
  return <>
    <PageHeader icon={Sun} title="今日" subtitle={day(now)} actions={<>
      <Capsule color="var(--series-6)">今日更新 {today.length}</Capsule>
      <button className="action primary ml-2" onClick={()=>edit({})}><Plus size={17}/>新记录</button>
    </>}/>
    <div className="dash">
      <div className="space-y-5 min-w-0">
        <Section name="archive" accent="var(--series-6)">
          <SectionHead title="档案构成" icon={Disc3} accent="var(--series-6)" meta="01"/>
          <span className="pulse-stat-value">{rows.length} <small className="text-sm text-ash">条记录</small></span>
          <SegmentBar name="archive" label="各类记录占比" parts={parts} height={7}/>
          <Legend parts={parts}/>
        </Section>
        <Section name="capture" accent="var(--hand)">
          <SectionHead title="快速记录" icon={SquarePen} accent="var(--hand)" meta="02"/>
          {["经历","求职","目标"].map((kind,i)=>{
            const [Icon,color]=kinds[kind]
            return <button className="action justify-start" key={kind} onClick={()=>edit({kind})}>
              <Icon size={16} color={color}/>{["写下一段经历","记录求职进展","设定一个目标"][i]}<ArrowRight className="ml-auto" size={15}/>
            </button>
          })}
        </Section>
      </div>
      <Clock now={now}/>
      <div className="recent min-w-0 space-y-5">
        <Section name="recent" accent="var(--series-2)">
          <SectionHead title="最近更新" icon={History} accent="var(--series-2)" meta="03"/>
          {rows.length? <div>{rows.slice(0,4).map(r=><Row key={r.key} record={r} select={select}/>)}</div>:
            <div className="py-6 text-center text-sm text-ash">这里会显示最近保存的记录。</div>}
          <button className="flex items-center gap-2 text-sm text-glow self-start" onClick={()=>view("全部")}>查看全部档案 <ArrowRight size={15}/></button>
        </Section>
        <Section name="review" accent={warning}>
          <SectionHead title="待确认与复核" icon={ListChecks} accent={warning} meta={String(review.length)}/>
          {review.length?<div className="max-h-52 overflow-auto">{review.map(r=><Row key={r.key} record={r} select={select}/>)}</div>:
            <p className="text-sm text-ash py-2">目前没有需要复核的判断。</p>}
        </Section>
      </div>
    </div>
  </>
}

function Library({rows,all,filter,initial,edit,select,startAchievement}) {
  const [q,search]=useState("")
  const [picked,pick]=useState(initial)
  const matches=rows.filter(r=>(filter==="全部" || r.kind===filter) &&
    [r.key,r.kind,r.when,r.created,r.body,status(r)].some(s=>s.toLowerCase().includes(q.trim().toLowerCase())))
  const r=all[picked] || matches[0]
  const versions=r && (Object.values(all) as SnapshotRecord[]).filter(x=>x.uid===r.uid).sort((a,b)=>b.version-a.version)
  return <>
    <PageHeader icon={BookOpen} title={filter==="全部"?"全部档案":filter} actions={<>
      <label className="flex items-center gap-2"><Search size={16}/><input type="search" placeholder="搜索正文、时间或编号" aria-label="搜索" value={q} onChange={e=>{search(e.target.value);pick(null)}}/></label>
      <button className="action primary" onClick={()=>edit({kind:filter==="全部"?"经历":filter})}><Plus size={17}/>新记录</button>
    </>}/>
    <div className="grid grid-cols-[minmax(215px,30%)_1fr] gap-5 items-start">
      <Section name="matches" accent="var(--series-6)">
        <SectionHead title="记录" icon={Layers} accent="var(--series-6)" meta={String(matches.length)}/>
        <div className="overflow-auto max-h-[56vh]">
          {matches.map(item=><Row key={item.key} record={item} select={pick} active={item.uid===r?.uid}/>)}
          {!matches.length && <p className="text-ash text-sm">{q?"没有匹配的记录。":"暂无记录。"}</p>}
        </div>
      </Section>
      {r && <Section name="detail" accent={kinds[r.kind][1]}>
        <SectionHead title={r.kind} icon={kinds[r.kind][0]} accent={kinds[r.kind][1]} actions={<>
          <select aria-label="历史版本" value={r.key} onChange={e=>pick(e.target.value)}>
            {versions.map(v=><option key={v.key} value={v.key}>第 {v.version} 版 · {v.created.slice(0,16).replace("T"," ")}</option>)}
          </select>
          {r.kind==="经历" && <button className="action" onClick={()=>startAchievement(r.key)}><Sparkles size={15}/>整理为成果</button>}
          {versions[0]===r && <button className="action" onClick={()=>edit(r)}><FilePenLine size={15}/>修订</button>}
        </>}/>
        <div className="flex items-center gap-3 flex-wrap text-sm text-ash break-all">
          {status(r)&& <Capsule color={r.review?warning:"var(--glow)"}>{status(r)}</Capsule>}
          {r.when && <span>发生于 {r.when}</span>}<span className="font-mono text-xs">{r.key}</span>
        </div>
        <article className="py-5 whitespace-pre-wrap break-words leading-8">{r.body}</article>
        {r.links.length>0 && <div className="border-t pt-3">
          <p className="text-sm text-ash">关联的原始版本{r.review?" · 依据有新版，请核对后修订":""}</p>
          {r.links.map(key=><Row key={key} record={all[key]} select={select}/>)}
        </div>}
      </Section>}
    </div>
  </>
}

createRoot(document.getElementById("root")).render(<App/>)
