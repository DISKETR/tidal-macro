// Exception-only handoff between the existing Pages report and version steps.
// The workspace flag can force a stop; it is never publication evidence.
import fs from 'node:fs/promises'
import {constants as flags} from 'node:fs'
import {createHash} from 'node:crypto'
import {basename,dirname,isAbsolute,join,relative,resolve} from 'node:path'

const workflow='DISKETR/tidal-macro/.github/workflows/pages.yml@refs/heads/main'
const repo='DISKETR/tidal-macro'
const rootFlag='.tidal-report-carry-pending'
const envKey='TIDAL_REPORT_CARRY_SHA256'
const fileStem='tidal-report-carry-'
const names=['market','news','calendar','report']
export const reportCarryMaxBytes=Object.freeze({market:8*1024**2,news:2*1024**2,calendar:2*1024**2,report:4*1024**2})
const maxHandoffBytes=4096
const jobMillis=10*60*1000 // existing Pages build deadline, not a source cutoff allowance
const openRead=flags.O_RDONLY|flags.O_NOFOLLOW|flags.O_NONBLOCK
const createPrivate=flags.O_WRONLY|flags.O_EXCL|flags.O_CREAT|flags.O_NOFOLLOW|flags.O_NONBLOCK
const sha=raw=>createHash('sha256').update(raw).digest('hex')
const digest=value=>typeof value==='string' && /^[a-f0-9]{64}(?![\s\S])/.test(value)
const identity=value=>typeof value==='string' && /^[1-9][0-9]{0,18}(?![\s\S])/.test(value)
const holder=/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d\.\d{3}Z(?![\s\S])/
const previous=/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,6})?(?:Z|\+00:00)(?![\s\S])/
const author=/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,6})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)(?![\s\S])/
const source=/^((?!0000-)\d{4}-\d\d-\d\d)T((?:[01]\d|2[0-3]):[0-5]\d)(?::([0-5]\d)(?:\.(\d+))?)?(Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)(?![\s\S])/

class CarryHold extends Error {
  constructor(message) {
    super(message)
    this.code='REPORT_CARRY_HELD'
  }
}
const requireCarry=(ok,why)=>{if (!ok) throw new CarryHold(why)}
const closedError=error=>error instanceof CarryHold ? error :
  new CarryHold('沿用凭证或本批原件无法安全读写')
const own=(object,key)=>Object.hasOwn(object,key)
const exact=(value,keys)=>value && typeof value==='object' && !Array.isArray(value) &&
  Object.keys(value).length===keys.length && keys.every(k=>own(value,k))

// Common subset of B3 source admission, the existing Python Pages stamp,
// C3's next-reader and D2 carry readers. Compare ALL fractional digits here.
// 24:00 is accepted by the ordinary writer but not by Python fromisoformat.
function clock(value,pattern=source) {
  requireCarry(typeof value==='string' && pattern.test(value),'沿用时钟不符合发布格式')
  const match=source.exec(value)
  requireCarry(match,'沿用时钟不符合发布格式')
  const [,day,time,seconds='00',digits='',zone]=match
  const midnight=Date.parse(day+'T00:00:00Z')
  const whole=Date.parse(day+'T'+time+':'+seconds+zone)
  requireCarry(Number.isFinite(midnight) && new Date(midnight).toISOString().slice(0,10)===day &&
    Number.isFinite(whole),'沿用时钟日期或时区不合法')
  return {whole,fraction:digits.replace(/0+$/,'')}
}
const cmp=(a,b)=>a.whole-b.whole || (a.fraction===b.fraction?0:a.fraction<b.fraction?-1:1)
const millis=c=>c.whole+Number(c.fraction.slice(0,3).padEnd(3,'0'))

function parse(raw) {
  return JSON.parse(new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(raw))
}
function clocks(batch,issued,priorBuilt) {
  // The raw calendar is also one of the reader's independently decoded parts.
  parse(batch.calendar)
  const held=clock(issued,holder)
  const laterMarket=cmp(clock(parse(batch.market).asOf),held)>0
  const laterNews=cmp(clock(parse(batch.news).checked),held)>0
  requireCarry(laterMarket || laterNews,'当前原件没有需要阻断的截止时钟')
  if (priorBuilt!==undefined) {
    const prior=clock(priorBuilt,previous)
    requireCarry(cmp(prior,held)<=0,'已核实构建晚于本次尝试签发')
    const {reports}=parse(batch.report)
    requireCarry(Array.isArray(reports) && reports.length &&
      reports.every(r=>cmp(clock(r?.created,author),prior)<=0),'原稿签发晚于已核实的上一构建')
  }
  return laterMarket?(laterNews?'both':'market'):'news'
}

const absolute=path=>typeof path==='string' && isAbsolute(path) && resolve(path)===path
const outside=(base,target)=>relative(base,target).startsWith('../')
const workspaceFrom=store=>resolve(store,'..','..')
const candidateToken=(temp,run,attempt)=>join(temp,fileStem+run+'-'+attempt+'.json')

// Negative indications have no authority to publish. Locate only the fixed
// pending flag in the actual workspace and the literally named run files in
// a still-locatable runner directory; never enumerate candidate directories.
async function hasResidual(store,env) {
  const workspace=workspaceFrom(store)
  if (own(env,envKey) || await exists(join(workspace,rootFlag))) return true
  const {RUNNER_TEMP:temp,GITHUB_RUN_ID:run,GITHUB_RUN_ATTEMPT:attempt}=env
  if (!absolute(temp) || !identity(run) || !identity(attempt) ||
      !outside(workspace,temp) || !outside(temp,workspace)) return false
  let st
  try {st=await fs.lstat(temp)} catch (error) {
    if (error.code==='ENOENT') return false
    throw error
  }
  // 0775 is not evidence of a carry. Do type/alias checks to avoid probing
  // an alternate location; apply strict ownership/mode only to a found case.
  requireCarry(st.isDirectory() && await fs.realpath(temp)===temp,'可定位的沿用临时目录有歧义')
  const token=candidateToken(temp,run,attempt)
  return await exists(token) || await exists(token+'.used')
}

function scope(store,env=process.env) {
  const isOfficial=env.GITHUB_ACTIONS==='true' && env.GITHUB_REPOSITORY===repo &&
    env.GITHUB_REF==='refs/heads/main' && env.GITHUB_WORKFLOW_REF===workflow &&
    env.GITHUB_JOB==='build' && ['schedule','workflow_dispatch'].includes(env.GITHUB_EVENT_NAME)
  if (!isOfficial) {
    requireCarry(!own(env,envKey),'非正式发布步骤不能使用异常沿用凭证')
    return
  }
  const {GITHUB_REPOSITORY_ID:id,GITHUB_RUN_ID:run,GITHUB_RUN_ATTEMPT:attempt,GITHUB_SHA:head,
    GITHUB_WORKSPACE:workspace,RUNNER_TEMP:temp}=env
  requireCarry(id==='1496372932' && identity(run) && identity(attempt) &&
    typeof head==='string' && /^[a-f0-9]{40}(?![\s\S])/.test(head),'无法绑定当前发布作业')
  requireCarry(absolute(workspace) && absolute(temp) && resolve(store)===join(workspace,'public','store') &&
    outside(workspace,temp) && outside(temp,workspace),'发布工作区和临时目录不独立')
  const token=candidateToken(temp,run,attempt)
  return {workspace,temp,token,pending:join(workspace,rootFlag),used:token+'.used',run,attempt,head}
}
const owner=st=>BigInt(process.getuid())===st.uid
const sameInode=(a,b)=>a.dev===b.dev && a.ino===b.ino
const sameFile=(a,b)=>['dev','ino','size','mode','uid','gid','nlink','mtimeNs','ctimeNs'].every(k=>a[k]===b[k])
async function ownedDir(path) {
  const st=await fs.lstat(path,{bigint:true})
  requireCarry(st.isDirectory() && owner(st) && !(st.mode&0o022n) && await fs.realpath(path)===path,
    '发布临时目录不是自有普通目录')
}
async function locations(s,store) {
  await ownedDir(s.workspace)
  await ownedDir(s.temp)
  requireCarry(await fs.realpath(store)===resolve(store),'异常沿用原件目录不能是链接')
}
async function exists(path) {
  try {await fs.lstat(path); return true} catch (error) {
    if (error.code==='ENOENT') return false
    throw error
  }
}
const privateFile=st=>st.isFile() && st.nlink===1n && owner(st) && (st.mode&0o777n)===0o600n
const regular=st=>st.isFile() && st.nlink===1n
async function readBounded(path,limit,check,why) {
  // O_NONBLOCK also avoids waiting on a non-file substituted for a handoff.
  const fd=await fs.open(path,openRead)
  try {
    const before=await fd.stat({bigint:true})
    requireCarry(check(before) && before.size<=BigInt(limit),why)
    const bytes=Buffer.alloc(Number(before.size)+1)
    let at=0
    while (at<bytes.length) {
      const {bytesRead}=await fd.read(bytes,at,bytes.length-at,at)
      if (!bytesRead) break
      at+=bytesRead
    }
    requireCarry(BigInt(at)===before.size && sameFile(before,await fd.stat({bigint:true})) &&
      sameFile(before,await fs.lstat(path,{bigint:true})),why)
    return bytes.subarray(0,at)
  } finally {await fd.close()}
}
async function createFlag(path) {
  const fd=await fs.open(path,createPrivate,0o600)
  try {
    const first=await fd.stat({bigint:true})
    requireCarry(privateFile(first) && first.size===0n && sameFile(first,await fs.lstat(path,{bigint:true})),
      '沿用作业标识不是独占的私有文件')
    await fd.sync()
  } finally {await fd.close()}
}
async function openEnv(path,s) {
  requireCarry(typeof path==='string' && isAbsolute(path) && resolve(path)===path &&
    dirname(path)===join(s.temp,'_runner_file_commands') &&
    /^set_env_[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}(?![\s\S])/.test(basename(path)),
    '无法绑定当前步骤的环境交接文件')
  await ownedDir(dirname(path))
  const fd=await fs.open(path,flags.O_WRONLY|flags.O_APPEND|flags.O_NOFOLLOW|flags.O_NONBLOCK)
  try {await checkEnv(fd,path); return fd} catch (error) {await fd.close();throw error}
}
async function checkEnv(fd,path) {
  const st=await fd.stat({bigint:true})
  requireCarry(regular(st) && owner(st) && !(st.mode&0o022n) && st.size===0n &&
    sameFile(st,await fs.lstat(path,{bigint:true})),'环境交接文件受损或已有签名')
}
export function assertReportCarrySizes(bytes) {
  for (const k of names) requireCarry(Buffer.isBuffer(bytes[k]) && bytes[k].length>0 &&
    bytes[k].length<=reportCarryMaxBytes[k],k+' 原件超出沿用时网页核验的字节上限或缺失')
}
async function originals(store) {
  const batch={}
  for (const k of names) batch[k]=await readBounded(join(store,k+'.json'),reportCarryMaxBytes[k],regular,
    k+' 原件不稳定、不是普通文件或超出沿用上限')
  assertReportCarrySizes(batch)
  return batch
}
function sameBatch(a,b) {
  requireCarry(names.every(k=>a[k].equals(b[k])),'本批四件原始字节在核验期间发生变化')
}
function hashes(batch) {
  const aggregate=createHash('sha256')
  const pieces={}
  for (const k of names) {
    aggregate.update(batch[k])
    pieces[k]=sha(batch[k])
  }
  return {aggregate:aggregate.digest('hex'),pieces}
}
function allHashes(a,b) {
  return exact(a,['aggregate','pieces']) && digest(a.aggregate) && a.aggregate===b.aggregate &&
    exact(a.pieces,names) && names.every(k=>digest(a.pieces[k]) && a.pieces[k]===b.pieces[k])
}
const fields=['run','attempt','head','heldAt','verifiedAt','priorBuilt','blocked','hashes']

export async function keepVerifiedReport({store,bytes,heldAt}) {
  try {
    const s=scope(store)
    if (!s) return false
    await locations(s,store)
    requireCarry(!own(process.env,envKey) && !await exists(s.pending) &&
      !await exists(s.token) && !await exists(s.used),'当前作业已有异常沿用记录')
    assertReportCarrySizes(bytes)
    const blocked=clocks(bytes,heldAt)
    sameBatch(bytes,await originals(store))
    const file=process.env.GITHUB_ENV
    const env=await openEnv(file,s)
    try {
      // Reserve before entering the expensive verifier. Any interrupted
      // operation leaves a non-authorizing flag, not a false normal path.
      await createFlag(s.pending)
      const token=await fs.open(s.token,createPrivate,0o600)
      try {
        requireCarry(privateFile(await token.stat({bigint:true})),'沿用凭证文件不安全')
        const {verifyReportPrior}=await import('./verified-report-prior.mjs')
        let prior
        try {prior=await verifyReportPrior(bytes.report)} catch {
          throw new CarryHold('没有可核实的上一次线上原稿')
        }
        const reportHash=sha(bytes.report)
        requireCarry(prior.reportHash===reportHash,'已核实的原稿摘要与本地原件不一致')
        const priorBuilt=prior.built
        requireCarry(clocks(bytes,heldAt,priorBuilt)===blocked,'当前截止分类在核验期间发生变化')
        sameBatch(bytes,await originals(store))
        const verifiedAt=new Date().toISOString()
        const age=millis(clock(verifiedAt,holder))-millis(clock(heldAt,holder))
        requireCarry(age>=0 && age<=jobMillis,'沿用核验超出当前作业时窗')
        const record={run:s.run,attempt:s.attempt,head:s.head,heldAt,verifiedAt,priorBuilt,blocked,hashes:hashes(bytes)}
        const raw=Buffer.from(JSON.stringify(record))
        await token.writeFile(raw)
        await token.sync()
        const st=await token.stat({bigint:true})
        requireCarry(privateFile(st) && st.size===BigInt(raw.length) &&
          sameFile(st,await fs.lstat(s.token,{bigint:true})),'沿用凭证未持久保存')
        await readBounded(s.pending,0,privateFile,'工作区的沿用标识缺失或不安全')
        await checkEnv(env,file)
        // Do not write source strings, reports, paths or tokens to GITHUB_ENV.
        await env.appendFile(envKey+'='+sha(raw)+'\n','ascii')
        await env.sync()
      } finally {await token.close()}
    } finally {await env.close()}
    return true
  } catch (error) {throw closedError(error)}
}

const versionName='version.json'
const outputFile=st=>regular(st) && owner(st) && (st.mode&0o600n)===0o600n && !(st.mode&0o7022n)

async function pinDirectory(path) {
  const dir=await fs.open(path,openRead|flags.O_DIRECTORY)
  try {
    const id=await dir.stat({bigint:true})
    const through=process.platform==='darwin'?null:'/proc/self/fd/'+dir.fd
    const assertVisible=async()=>{
      const now=await fs.lstat(path,{bigint:true})
      requireCarry(now.isDirectory() && sameInode(now,id) && now.uid===id.uid && now.mode===id.mode &&
        await fs.realpath(path)===path,'版本目录在签版期间发生变化')
    }
    requireCarry(id.isDirectory() && owner(id) && !(id.mode&0o022n) &&
      (through===null || sameInode(id,await fs.stat(through,{bigint:true}))),'无法固定自有的版本目录')
    await assertVisible()
    return {dir,id,path,through,assertVisible}
  } catch (error) {await dir.close();throw error}
}

// Darwin has no procfs directory indirection. Only the exceptional signer
// needs this helper. Send verified originals on a private pipe, never argv.
async function writeDarwin(workspace,directory,s,bytes,meta,token) {
  const {spawnSync}=await import('node:child_process')
  // A pathname lookup by the interpreter could execute a replaced workspace
  // before the helper's own visibility checks. Compile only the pinned bytes.
  const bootstrap=`
import os, stat
def check(ok):
    if not ok:
        raise SystemExit(1)

flags = os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK
scripts = os.open('scripts', flags | os.O_DIRECTORY, dir_fd=3)
directory = os.fstat(scripts)
check(directory.st_uid == os.getuid() and not directory.st_mode & 0o022)
name = 'reportCarryDarwin.py'
with open(os.open(name, flags, dir_fd=scripts), 'rb') as source:
    before = os.fstat(source.fileno())
    check(stat.S_ISREG(before.st_mode) and before.st_uid == os.getuid() and
          before.st_nlink == 1 and not before.st_mode & 0o7022 and 0 < before.st_size <= 65536)
    code = source.read(before.st_size + 1)
    after = os.fstat(source.fileno())
    check(len(code) == before.st_size == after.st_size and
          before.st_mode == after.st_mode and before.st_uid == after.st_uid and after.st_nlink == 1 and
          before.st_mtime_ns == after.st_mtime_ns and before.st_ctime_ns == after.st_ctime_ns)
    check(os.path.samestat(before, os.stat(name, dir_fd=scripts, follow_symlinks=False)))
os.fchdir(scripts)
os.close(scripts)
exec(compile(code, name, 'exec'), {'__name__': '__main__', '__file__': name})
`
  const runner=await pinDirectory(s.temp)
  try {
    const dirs=[workspace,directory,runner]
    const pins=dirs.map(({id,path})=>({path,dev:String(id.dev),ino:String(id.ino),mode:Number(id.mode)}))
    const originals=[token,...names.map(k=>bytes[k])]
    const header={pins,run:s.run,attempt:s.attempt,version:JSON.stringify(meta),sizes:originals.map(b=>b.length)}
    const result=spawnSync('/usr/bin/python3',['-I','-B','-S','-c',bootstrap],{
      env:{},stdio:['pipe','pipe','ignore',...dirs.map(d=>d.dir.fd)],
      input:Buffer.concat([Buffer.from(JSON.stringify(header)+'\n'),...originals]),
      timeout:30000,maxBuffer:1024
    })
    requireCarry(!result.error && result.status===0 && result.stdout?.toString()==='OK\n',
      '沿用凭证或本批原件无法安全读写')
    for (const dir of dirs) await dir.assertVisible()
  } finally {await runner.dir.close()}
}

// Only the carried version uses this path. Do not open or truncate the old
// target for writing, even after checking it. The two live Linux directory
// descriptors pin rename's endpoints. A workspace-only temp file stays out
// of cache/artifacts even if the command is killed before it can clean up.
async function writeCarriedVersion(store,s,bytes,meta,token) {
  const workspace=await pinDirectory(s.workspace)
  try {
    const directory=await pinDirectory(resolve(store))
    try {
      requireCarry(workspace.id.dev===directory.id.dev,'无法在同一文件系统原子写入异常版本')
      if (process.platform==='darwin') {
        await writeDarwin(workspace,directory,s,bytes,meta,token)
        return
      }
      const target=join(directory.through,versionName)
      const original=await fs.lstat(target,{bigint:true})
      requireCarry(outputFile(original),'已有版本目标不是安全的普通单链接文件')
      for (const k of names) {
        const source=await fs.lstat(join(directory.through,k+'.json'),{bigint:true})
        requireCarry(regular(source) && !sameInode(original,source),'版本目标与本批原件有别名')
      }
      const assertTarget=async()=>{
        requireCarry(sameFile(original,await fs.lstat(target,{bigint:true})),'已有版本目标在签版期间发生变化')
      }
      const draft=join(workspace.through,'.tidal-report-carry-version-'+s.run+'-'+s.attempt+'.tmp')
      const raw=Buffer.from(JSON.stringify(meta))
      const fd=await fs.open(draft,createPrivate,0o600)
      let drafted,renamed=false
      try {
        drafted=await fd.stat({bigint:true})
        requireCarry(privateFile(drafted) && !sameInode(drafted,original),'新版本未获得独占文件')
        await fd.writeFile(raw)
        if (drafted.gid!==original.gid) await fd.chown(Number(original.uid),Number(original.gid))
        await fd.chmod(Number(original.mode&0o777n))
        await fd.sync()
        const ready=await fd.stat({bigint:true})
        requireCarry(outputFile(ready) && ready.gid===original.gid && ready.mode===original.mode &&
          ready.size===BigInt(raw.length) && sameFile(ready,await fs.lstat(draft,{bigint:true})),
          '新版本未能以原权限完整写入')
        await workspace.assertVisible()
        await directory.assertVisible()
        sameBatch(bytes,await originals(directory.through))
        requireCarry(token.equals(await readBounded(s.token,maxHandoffBytes,privateFile,
          '签版前沿用凭证无法重读')),'签版前沿用凭证已改变')
        await readBounded(s.pending,0,privateFile,'签版前工作区沿用标识已变化')
        await assertTarget()
        // Exclusively consume once. Leave all independent stop flags in place.
        await createFlag(s.used)
        await assertTarget()
        requireCarry(sameFile(ready,await fs.lstat(draft,{bigint:true})),'待签版本在替换前发生变化')
        await fs.rename(draft,target)
        renamed=true
        await directory.dir.sync()
        await workspace.dir.sync()
        await workspace.assertVisible()
        await directory.assertVisible()
        const landed=await fs.lstat(target,{bigint:true})
        requireCarry(outputFile(landed) && sameInode(landed,ready) && landed.gid===ready.gid &&
          landed.mode===ready.mode && landed.size===ready.size,'原子替换后版本目标不一致')
        const targetCheck=st=>sameFile(st,landed)
        const actual=await readBounded(target,raw.length,targetCheck,'原子替换后版本目标不一致')
        requireCarry(raw.equals(actual),'原子替换后版本字节不一致')
        sameBatch(bytes,await originals(directory.through))
        requireCarry(targetCheck(await fs.lstat(target,{bigint:true})),'版本目录中的落物已改变')
      } finally {
        try {
          if (!renamed && drafted && await exists(draft) &&
              sameInode(drafted,await fs.lstat(draft,{bigint:true}))) await fs.unlink(draft)
        } finally {await fd.close()}
      }
    } finally {await directory.dir.close()}
  } finally {await workspace.dir.close()}
}

export async function readReportCarryHandoff(store) {
  try {
    if (!await hasResidual(store,process.env)) return
    const s=scope(store)
    requireCarry(s,'非正式发布步骤不能忽略遗留的异常沿用凭证')
    await locations(s,store)
    const [pending,token,used]=await Promise.all([exists(s.pending),exists(s.token),exists(s.used)])
    const env=process.env[envKey]
    requireCarry(!used,'当前作业已经使用过异常沿用凭证')
    requireCarry(pending && token && digest(env),'异常沿用的工作区、临时文件与环境凭证不完整')
    await readBounded(s.pending,0,privateFile,'工作区的沿用标识不是有效的零字节文件')
    const raw=await readBounded(s.token,maxHandoffBytes,privateFile,'沿用凭证不是有效的私有文件')
    requireCarry(sha(raw)===env,'临时原件和环境摘要不一致')
    const record=parse(raw)
    requireCarry(exact(record,fields) && Buffer.from(JSON.stringify(record)).equals(raw) &&
      record.run===s.run && record.attempt===s.attempt && record.head===s.head,
      '沿用凭证不属于当前作业')
    const held=clock(record.heldAt,holder)
    const verified=clock(record.verifiedAt,holder)
    const current=clock(new Date().toISOString(),holder)
    requireCarry(cmp(held,verified)<=0 && cmp(verified,current)<=0 &&
      millis(current)-millis(held)<=jobMillis,'沿用凭证已过本次作业时窗或时钟倒退')
    const bytes=await originals(store)
    requireCarry(allHashes(record.hashes,hashes(bytes)),'本批四件原始字节与已核验版本不一致')
    requireCarry(clocks(bytes,record.heldAt,record.priorBuilt)===record.blocked,
      '沿用截止分类不能用本批原件复算')
    return {bytes, async write(meta) {
      try {
        const built=clock(meta.built,holder)
        requireCarry(cmp(verified,built)<=0 && millis(built)-millis(held)<=jobMillis,
          '构建时刻与沿用凭证不一致')
        const combined={aggregate:meta.hash,pieces:{...meta.files,report:meta.reportHash}}
        requireCarry(exact(meta.files,names.slice(0,3)) && allHashes(record.hashes,combined),'版本标识不属于同批四件原件')
        const reportCarry={kind:'cutoff',heldAt:record.heldAt,priorBuilt:record.priorBuilt,
          reportHash:meta.reportHash,blocked:record.blocked}
        await writeCarriedVersion(store,s,bytes,{...meta,reportCarry},raw)
        return reportCarry
      } catch (error) {throw closedError(error)}
    }}
  } catch (error) {throw closedError(error)}
}
