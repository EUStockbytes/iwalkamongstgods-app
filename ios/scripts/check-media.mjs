// Read-only inventory of expected staging assets. Never open, play or copy media.
import {stat} from 'node:fs/promises';
import {createClient} from '@supabase/supabase-js';
import api from '../../iwag-production/api/ios.js';
const paths=[432,528,639].map(hz=>api.wellnessPath({track:'ios-healing-'+hz+'hz'}));
for(let day=8;day<=365;day++) paths.push(api.wellnessPath({day}));
const folders=new Map();
for(const path of paths){
  const [folder,name]=[path.slice(0,path.lastIndexOf('/')),path.split('/').at(-1)];
  const file=await stat(new URL('../../iwag-production/Content/'+path,import.meta.url));
  if(!file.size) throw Error('Empty asset: '+path);
  if(!folders.has(folder)) folders.set(folder,new Map());
  folders.get(folder).set(name,file.size);
}
console.log(paths.length+' local media paths verified');
if(process.argv.includes('--remote')){
  const url=process.env.SUPABASE_URL;
  if(!/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(url)) throw Error('Check Supabase origin');
  const db=createClient(url,process.env.SUPABASE_SERVICE_ROLE_KEY,{auth:{persistSession:false}});
  const bucket='iwag-wellness-private';
  const {data}=await db.storage.getBucket(bucket);
  if(!data || data.public!==false) throw Error('Private bucket required');
  for(const [folder,expected] of folders) {
    const {data,error}=await db.storage.from(bucket).list(folder,{limit:1000});
    if(error) throw Error('Could not inspect bucket');
    for(const [name,size] of expected) if(!data.some(f=>f.name===name&&f.metadata?.size===size)) throw Error('Check '+folder+'/'+name);
  }
  console.log('Private object names and byte counts match.');
}
