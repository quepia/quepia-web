import test from 'node:test'
import assert from 'node:assert/strict'
import { projectModule } from '../../scripts/lib/load-project-module.mjs'

const {prepareDocument, dispatchTelegramFiles} = projectModule('lib/zernio/telegram-files.ts', {
  '@/lib/sistema/assets-storage': {ASSET_BUCKET:'sistema-assets',isStoragePath:()=>false},
  '@/lib/sistema/google-drive-backup': {extractGoogleDriveFileId:()=>null,fetchDriveFile:async()=>new Response('abc')},
})
const path='b7b89fb5-82e9-4dc8-9965-39254251c0fc/test'
const job={project_id:path.split('/')[0],project_name:'Camping La Ribera',account_id:'ig1',position:1,total:2,attempts:1,notice_id:'notice',lease:'owner',
  version:{storage_path:path,original_filename:'01.png',file_size:3}}
const storage={from:()=>({download:async()=>({data:new Blob(['abc'])}),
  createSignedUrl:async()=>({data:{signedUrl:'https://example.org/file'}})})}

test('Uploads original bytes and filename from Storage or archived Drive',async()=>{
  for(const version of [job.version,{...job.version,storage_path:null,drive_file_id:'drive'}]){
    const {body,method}=await prepareDocument({storage},{...job,version},'123')
    assert.equal(method,'sendDocument')
    assert.equal(body.get('document').name,'01.png')
    assert.equal(await body.get('document').text(),'abc')
    assert.match(body.get('caption'),/1\/2/)
  }
})
test('Rejects foreign paths, missing versions, incomplete files and groups',async()=>{
  for (const version of [null,{storage_path:'other/file'},{...job.version,file_size:30}])
    await assert.rejects(prepareDocument({storage},{...job,version},'123'))
  await assert.rejects(prepareDocument({storage},job,'-123'))
})
test('Over 50 MB uses signed download instead of a compressed original',async()=>{
  const {body,method}=await prepareDocument({storage},{...job,version:{...job.version,file_size:51000000}},'123')
  assert.equal(method,'sendMessage')
  assert.match(body.get('text'),/example.org/)
})
test('Worker records delivery, retries explicit failures and quarantines uncertain uploads',async t=>{
  const original=global.fetch
  const env=process.env
  process.env={...env,TELEGRAM_CHAT_ID:'123',TELEGRAM_BOT_TOKEN:'mock'}
  t.after(()=>{global.fetch=original;process.env=env})
  for(const status of ['sent','pending','review']){
    const updates=[]
    let claimed=false
    const db={storage,rpc:async()=>{const data=claimed?null:{...job,total:1};claimed=true;return {data}},
      from:()=>({update(values){updates.push(values);return {eq(){return this},select(){return this},single:async()=>({data:{status:values.status}})}}})}
    global.fetch=async()=>{
      if(status==='review')throw Error('disconnected')
      return Response.json(status==='sent'?{ok:true,result:{chat:{id:123,type:'private'},message_id:17,document:{file_size:3}}}:{ok:false})
    }
    await dispatchTelegramFiles(db,Date.now()+20000)
    assert.deepEqual(updates.map(x=>x.status),['sending',status])
    if(status==='sent')assert.equal(updates.at(-1).message_id,17)
  }
})

test('Labels attachments per client and never reads an asset from another project',async()=>{
  const id='aabbbbbb-2222-4000-8000-333333333333'
  const other={...job,project_id:id,project_name:'Segundo cliente',account_id:'ig2'}
  await assert.rejects(prepareDocument({storage},other,'123'),/Ruta inválida/)
  for(const source of [id+'/reel.mp4',null]){
    const version={...job.version,storage_path:source,drive_file_id:source?null:'drive'}
    const {body}=await prepareDocument({storage},{...other,version},'123')
    assert.equal(body.get('caption'),'Segundo cliente · 1/2')
  }
  await assert.rejects(prepareDocument({storage},{...job,project_id:undefined},'123'))
  await assert.rejects(prepareDocument({storage},{...job,account_id:''},'123'))
  await assert.rejects(prepareDocument({storage},{...job,project_name:' '},'123'))
})
