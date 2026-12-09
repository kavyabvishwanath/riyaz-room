// Google Drive access for Riyaz Room: sign-in, listing, download, upload, title reading, saved settings.
// Exposes window.RiyazDrive. Uses the OAuth redirect flow so it works when the app is installed to the iPhone Home Screen.
(function(){
  const CFG=window.RIYAZ_CONFIG||{};
  const SCOPES='https://www.googleapis.com/auth/drive https://www.googleapis.com/auth/drive.appdata';
  const API='https://www.googleapis.com/drive/v3/';
  const UP='https://www.googleapis.com/upload/drive/v3/';
  const TK='riyaz.gtoken';
  const ls={get(k){try{return JSON.parse(localStorage.getItem(k)||'null')}catch(e){return null}},set(k,v){try{localStorage.setItem(k,JSON.stringify(v))}catch(e){}},del(k){try{localStorage.removeItem(k)}catch(e){}}};
  const appUrl=()=>location.origin+location.pathname;

  // Pick up the token Google hands back after sign-in (#access_token=…)
  (function captureToken(){
    if(!location.hash.includes('access_token='))return;
    const p=new URLSearchParams(location.hash.slice(1));
    const t=p.get('access_token'),exp=+p.get('expires_in')||3600,scope=p.get('scope')||'';
    if(t)ls.set(TK,{t,exp:Date.now()+(exp-60)*1000,scope});
    history.replaceState(null,'',appUrl());
  })();

  const token=()=>{const v=ls.get(TK);return v&&v.exp>Date.now()?v.t:null};
  // Google lets people untick the Drive box on its consent screen; then sign-in "works" but nothing loads.
  const missingDrive=()=>{const v=ls.get(TK);return !!(v&&v.scope&&!/auth\/drive(\s|$)/.test(v.scope))};
  const configured=()=>!!CFG.clientId&&!/YOUR_CLIENT_ID/.test(CFG.clientId);
  function signIn(){
    if(!configured())return;
    const u=new URL('https://accounts.google.com/o/oauth2/v2/auth');
    const params={client_id:CFG.clientId,redirect_uri:appUrl(),response_type:'token',scope:SCOPES,include_granted_scopes:'true'};
    if(missingDrive())params.prompt='consent';
    u.search=new URLSearchParams(params).toString();
    location.href=u.toString();
  }
  function signOut(){const t=ls.get(TK);ls.del(TK);if(t&&t.t)fetch('https://oauth2.googleapis.com/revoke?token='+encodeURIComponent(t.t),{method:'POST'}).catch(()=>{})}

  async function api(url,opts={}){
    const t=token();if(!t)throw{code:'needs_reauth',message:'Sign in to Google Drive again.'};
    let r;try{r=await fetch(url.startsWith('http')?url:API+url,{...opts,headers:{Authorization:'Bearer '+t,...(opts.headers||{})}})}
    catch(e){throw{code:'server_unavailable',message:'No connection to Google Drive.'}}
    if(r.status===401){ls.del(TK);throw{code:'needs_reauth',message:'Sign in to Google Drive again.'}}
    if(r.status===403){let m='';try{m=(await r.clone().json()).error.message}catch(e){}if(/insufficient|scope/i.test(m)){const v=ls.get(TK);if(v){v.scope='none';ls.set(TK,v)}throw{code:'needs_drive',message:'Google Drive access wasn’t allowed.'}}}
    if(r.status===404&&/files\/[\w-]+\?fields=id,name,owners/.test(url))throw{code:'no_folder',message:'This Google account can’t see the shared Piano folder.'};
    if(!r.ok){let m='';try{m=(await r.json()).error.message}catch(e){}throw{code:'tool_error',status:r.status,message:m||('Google Drive error '+r.status)}}
    return r;
  }
  const q=s=>encodeURIComponent(s);

  let folderId=ls.get('riyaz.folderId');
  // Find the lessons folder. It can be your own "Piano" folder or one someone shared with you;
  // when there are several, use the one with the most files (an empty folder never wins over Sir's lessons).
  let checked=false,folderInfo='';
  // A link like …/riyaz-room/?folder=<Drive folder id> pins the app to that folder (used to share lessons).
  (function pinFromLink(){
    const f=new URLSearchParams(location.search).get('folder');
    if(f&&/^[\w-]{10,}$/.test(f)){ls.set('riyaz.pinnedFolder',f);ls.del('riyaz.folderId');history.replaceState(null,'',appUrl())}
  })();
  async function folder(){
    if(folderId&&checked)return folderId;
    const own=ls.get('riyaz.source')==='mine';
    const pinned=own?'':(ls.get('riyaz.pinnedFolder')||CFG.folderId);
    if(pinned){
      try{const m=await (await api(`files/${pinned}?fields=id,name,owners(displayName),ownedByMe,description`)).json();folderId=m.id;isOwner=!!m.ownedByMe;manifestId=((m.description||'').match(MAN_RE)||[])[1]||(m.id===CFG.folderId&&CFG.indexId)||'';folderDesc=m.description||'';folderInfo=isOwner?m.name:`${m.name} (shared by ${((m.owners||[])[0]||{}).displayName||'owner'})`;checked=true;ls.set('riyaz.folderId',folderId);return folderId}
      catch(e){if(e&&(e.code==='needs_reauth'||e.code==='needs_drive'||e.code==='no_folder'))throw e;if(ls.get('riyaz.pinnedFolder'))throw{code:'no_folder',message:'This Google account can’t open that folder.'}}
    }
    const name=(CFG.folderName||'Piano').replace(/'/g,"\\'");
    const r=await (await api(`files?q=${q(`name='${name}' and mimeType='application/vnd.google-apps.folder' and trashed=false${own?" and 'me' in owners":''}`)}&fields=files(id,name)&pageSize=20&orderBy=createdTime`)).json();
    const cands=r.files||[];
    if(cands.length===1)folderId=cands[0].id;
    else if(cands.length>1){
      let best=null,most=-1;
      for(const f of cands){
        const c=await (await api(`files?q=${q(`'${f.id}' in parents and trashed=false`)}&fields=files(id)&pageSize=200`)).json();
        const n=(c.files||[]).length;if(n>most){most=n;best=f}
      }
      folderId=best.id;
    }
    else{const c=await (await api('files?fields=id',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:CFG.folderName||'Piano',mimeType:'application/vnd.google-apps.folder'})})).json();folderId=c.id}
    try{const m=await (await api(`files/${folderId}?fields=description,ownedByMe`)).json();folderDesc=m.description||'';manifestId=((folderDesc).match(MAN_RE)||[])[1]||'';isOwner=m.ownedByMe!==false}catch(e){isOwner=true}
    folderInfo=(CFG.folderName||'Piano')+(own?' (your Drive)':'');checked=true;ls.set('riyaz.folderId',folderId);return folderId;
  }
  // Which folder to use: Kavya's lessons (default), your own Piano folder, or a folder link someone shared with you.
  function folderIdFromLink(t){t=(t||'').trim();const m=t.match(/folders\/([\w-]{10,})/)||t.match(/[?&]id=([\w-]{10,})/)||t.match(/^([\w-]{20,})$/);return m?m[1]:''}
  function useSource(kind,link){
    if(kind==='link'){const id=folderIdFromLink(link);if(!id)return false;ls.set('riyaz.pinnedFolder',id);ls.del('riyaz.source')}
    else if(kind==='mine'){ls.del('riyaz.pinnedFolder');ls.set('riyaz.source','mine')}
    else{ls.del('riyaz.pinnedFolder');ls.del('riyaz.source')}
    ls.del('riyaz.folderId');ls.del('riyaz.drive');folderId=null;checked=false;manifestId='';return true;
  }
  const source=()=>ls.get('riyaz.source')==='mine'?'mine':ls.get('riyaz.pinnedFolder')&&ls.get('riyaz.pinnedFolder')!==CFG.folderId?'link':'default';

  // Google doesn't show a shared folder's contents to the people it's shared with (they get an empty list),
  // but they can open each file by its ID. So the owner's app keeps a lesson index (riyaz-index.json) in the
  // folder, and its ID in the folder's description; everyone else reads the index instead of listing.
  const MAN_RE=/riyaz-index:([\w-]{10,})/;
  let isOwner=false,manifestId='',folderDesc='';
  async function readIndex(){
    if(!manifestId)throw{code:'no_index',message:'The folder owner’s app hasn’t shared the lesson list yet.'};
    const m=await (await api(`files/${manifestId}?alt=media`)).json();
    return m.files||[];
  }
  async function publishIndex(files){
    if(!isOwner)return;
    const id=await folder();
    const body=new Blob([JSON.stringify({updated:new Date().toISOString(),files:files.filter(f=>f.title!=='riyaz-index.json')})],{type:'application/json'});
    if(manifestId){
      try{await api(UP+`files/${manifestId}?uploadType=media`,{method:'PATCH',body});return}
      catch(e){if(!(e&&e.status===404))throw e}
    }
    const r=await upload('riyaz-index.json',body,'application/json',id);manifestId=r.id;
    folderDesc=(folderDesc.replace(MAN_RE,'').trim()+`\nriyaz-index:${manifestId} (Riyaz Room lesson list, please keep)`).trim();
    await api(`files/${id}`,{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({description:folderDesc})});
  }

  async function list(){
    const id=await folder();
    if(!isOwner&&manifestId)return readIndex();
    let files=[],page='';
    for(let i=0;i<20;i++){
      const r=await (await api(`files?q=${q(`'${id}' in parents and trashed=false`)}&fields=nextPageToken,files(id,name,mimeType,size,createdTime,webViewLink)&pageSize=1000${page?'&pageToken='+q(page):''}`)).json();
      files=files.concat((r.files||[]).map(f=>({id:f.id,title:f.name,mimeType:f.mimeType,fileSize:f.size||'0',createdTime:f.createdTime,viewUrl:f.webViewLink})));
      page=r.nextPageToken;if(!page)break;
    }
    if(!files.length&&!isOwner)return readIndex(); // someone else's folder: Google hides its contents from us
    return files;
  }
  async function blob(id){return (await api(`files/${id}?alt=media`)).blob()}
  async function upload(name,blob,mime,parent){
    const meta={name,parents:[parent||await folder()]};
    const fd=new FormData();fd.append('metadata',new Blob([JSON.stringify(meta)],{type:'application/json'}));fd.append('file',new Blob([blob],{type:mime||blob.type||'application/octet-stream'}));
    return (await api(UP+'files?uploadType=multipart&fields=id',{method:'POST',body:fd})).json();
  }
  // Read the text printed on a note photo: Drive's own OCR runs when an image is copied as a Google Doc.
  async function readText(id){
    const c=await (await api(`files/${id}/copy?ocrLanguage=en&fields=id`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:'riyaz-reading-title',mimeType:'application/vnd.google-apps.document'})})).json();
    try{return await (await api(`files/${c.id}/export?mimeType=text/plain`)).text()}
    finally{api(`files/${c.id}`,{method:'DELETE'}).catch(()=>{})}
  }

  // Saved choices (matches, names, practice notes) live in a private app-only file in your Drive.
  let stateId=null;
  async function loadState(){
    const r=await (await api(`files?spaces=appDataFolder&q=${q("name='riyaz-state.json'")}&fields=files(id)`)).json();
    if(!r.files||!r.files.length)return null;stateId=r.files[0].id;
    try{return await (await api(`files/${stateId}?alt=media`)).json()}catch(e){return null}
  }
  async function saveState(obj){
    const body=new Blob([JSON.stringify(obj)],{type:'application/json'});
    if(stateId){await api(UP+`files/${stateId}?uploadType=media`,{method:'PATCH',body});return}
    const r=await upload('riyaz-state.json',body,'application/json','appDataFolder');stateId=r.id;
  }

  window.RiyazDrive={configured,missingDrive,token,signIn,signOut,list,blob,upload,readText,loadState,saveState,folder,folderInfo:()=>folderInfo,isOwner:()=>isOwner,hasIndex:()=>!!manifestId,publishIndex,useSource,source,folderIdFromLink};
})();
