// Firebase Web SDK 設定。這些值是瀏覽器用的公開設定，不包含伺服器金鑰。
window.HAN_FIREBASE_CONFIG = {
  apiKey: "AIzaSyAHPVXL5XADWWyOxh34lT7yi68Y4X21uFA",
  authDomain: "han-notebook-v2.firebaseapp.com",
  projectId: "han-notebook-v2",
  storageBucket: "han-notebook-v2.firebasestorage.app",
  messagingSenderId: "505462734701",
  appId: "1:505462734701:web:eff0f469048501deb52464",
};

// Private image transport. No Drive links or credentials in Firestore.
const HanPhotos = (() => {
  const endpoint = "https://script.google.com/macros/s/AKfycbxODxSlmIDsrqOGEzlMnS4xGMTR5UvhJB6f4nS_rr6AcDwR5OfVC5M5Xuivd5V_kE2KgQ/exec";
  const supported = /^(image\/(png|jpeg|webp|gif))$/;
  const isDrive = a => HanFolder.isLocal(a) || /^drive:[A-Za-z0-9_-]{15,150}$/.test(a?.path);
  const legacy = a => /^https:\/\/firebasestorage\.googleapis\.com\/v0\/b\/han-notebook-v2\.firebasestorage\.app\/o\//.test(a?.url);
  async function request(user, action, fields) {
    if (!user) throw Error("請重新連線再試。");
    if (!endpoint.startsWith("https://script.google.com/macros/s/")) throw Error("圖片服務尚未完成設定。");
    const token = await user.getIdToken();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 90000);
    let result;
    try {
      const response = await fetch(endpoint, {
        method: "POST", credentials: "omit", redirect: "follow",
        headers: { "Content-Type": "text/plain;charset=UTF-8" },
        body: JSON.stringify({ ...fields, action, token }), signal: controller.signal,
      });
      if (!response.ok) throw Error();
      result = await response.json();
    } catch {
      throw Error("圖片服務未回應，請稍後重試。");
    } finally { clearTimeout(timer); }
    if (!result?.ok) throw Error(result?.error || "圖片操作失敗。");
    return result;
  }

  function encode(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(Error("無法讀取圖片。"));
      reader.onload = () => resolve(reader.result.split(",")[1]);
      reader.readAsDataURL(file);
    });
  }

  const cache = new Map();
  async function load(user, a, full) {
    if(HanFolder.isLocal(a))return URL.createObjectURL(await HanFolder.read(a));
    if (!isDrive(a)) {
      if (legacy(a)) return a.url;
      throw Error("無效的附件。");
    }
    if (!user) throw Error("尚未連線。");
    const key = user.uid + ":" + a.path;
    if (!full && cache.has(key)) return cache.get(key);
    const pending = request(user, full ? "read" : "thumb", { id: a.path.slice(6) }).then(r => {
      if (!supported.test(r.type) || !r.data) throw Error("無法顯示圖片。");
      const raw = atob(r.data);
      const bytes = new Uint8Array(raw.length);
      for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
      return URL.createObjectURL(new Blob([bytes], { type: r.type }));
    });
    if (!full) {
      if (cache.size >= 50) {
        const oldest = cache.keys().next().value;
        cache.get(oldest).then(url => URL.revokeObjectURL(url), () => {});
        cache.delete(oldest);
      }
      cache.set(key, pending);
      pending.catch(() => cache.delete(key));
    }
    return pending;
  }

  const visible = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      visible.unobserve(entry.target);
      entry.target.showThumb();
    }
  });
  function bind(button, image, a, getUser, preview, report) {
    image.alt = a.name;
    image.showThumb = async () => {
      try {
        const url=await load(getUser(), a, false);
        if(HanFolder.isLocal(a)){
          if(!image.isConnected){URL.revokeObjectURL(url);return}
          delete image.dataset.waitFolder;
          image.onload=image.onerror=()=>URL.revokeObjectURL(url);
        }
        image.src=url;
      }
      catch { if(HanFolder.isLocal(a))image.dataset.waitFolder="1"; image.alt = "點擊讀取"; }
    };
    queueMicrotask(() => { if (image.isConnected) visible.observe(image); });
    button.addEventListener("click", async () => {
      if (button.disabled) return;
      button.disabled = true;
      button.setAttribute("aria-busy","true");
      try {
        const url = await load(getUser(), a, true);
        if (button.isConnected) preview({ ...a, url });
        else if (isDrive(a)) URL.revokeObjectURL(url);
      } catch (error) { report(error.message); }
      finally { button.disabled = false; button.removeAttribute("aria-busy"); }
    });
  }
  return { bind, isDrive, legacy, request, supported, encode };
})();

function createPhotoPicker(form) {
  const text = value => String(value || "").trim();
  let busy = false;
  let batchId;
  const attachmentInput = document.querySelector("#attachmentInput");
  const attachmentDropzone = document.querySelector("#attachmentDropzone");
  const attachmentChooseButton = document.querySelector("#attachmentChooseButton");
  const attachmentPreviewList = document.querySelector("#attachmentPreviewList");
  const attachmentStatus = document.querySelector("#attachmentStatus");
  const MAX_ATTACHMENTS = 10;
  const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
  let selectedAttachments = [];
  attachmentDropzone?.addEventListener("click", (event) => {
    if (busy || event.target === attachmentChooseButton || event.target === attachmentInput) return;
    attachmentDropzone.focus();
    if (attachmentStatus) attachmentStatus.textContent = "已準備貼上圖片，請按 Ctrl＋V；選檔請按「選擇圖片」。";
  });
  attachmentChooseButton?.addEventListener("click", (event) => {
    event.stopPropagation();
    attachmentInput?.click();
  });
  attachmentInput?.addEventListener("change", () => {
    addAttachmentFiles(attachmentInput.files);
    attachmentInput.value = "";
  });
  attachmentDropzone?.addEventListener("dragover", (event) => {
    event.preventDefault();
    attachmentDropzone.classList.add("is-dragging");
  });
  attachmentDropzone?.addEventListener("dragleave", () => attachmentDropzone.classList.remove("is-dragging"));
  attachmentDropzone?.addEventListener("drop", (event) => {
    event.preventDefault();
    attachmentDropzone.classList.remove("is-dragging");
    addAttachmentFiles(event.dataTransfer?.files);
  });
  document.addEventListener("paste", (event) => {
    const active = document.activeElement;
    if (attachmentDropzone && (active === attachmentDropzone || attachmentDropzone.contains(active))) handlePaste(event);
  });
  const openAttachmentPreview = (attachment) => {
    const url = text(attachment?.url || attachment?.download_url);
    if (!url) return;
    const overlay = document.createElement("div");
    overlay.className = "attachment-preview-overlay";
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-label", text(attachment?.name) || "圖片預覽");
    const panel = document.createElement("div");
    panel.className = "attachment-preview-panel";
    const close = document.createElement("button");
    close.type = "button";
    close.className = "attachment-preview-close";
    close.textContent = "×";
    close.setAttribute("aria-label", "關閉圖片預覽");
    const image = document.createElement("img");
    image.src = url;
    image.alt = text(attachment?.name) || "圖片預覽";
    const footer = document.createElement("div");
    footer.className = "attachment-preview-footer";
    const name = document.createElement("span");
    name.textContent = text(attachment?.name) || "圖片";
    const link = document.createElement("a");
    link.href = url;
    link.target = "_blank";
    link.rel = "noopener";
    link.textContent = "開啟原圖";
    footer.append(name, link);
    panel.append(close, image, footer);
    overlay.append(panel);
    document.body.append(overlay);
    const closePreview = () => {
      overlay.remove();
      document.removeEventListener("keydown", onKey);
    };
    const onKey = (event) => {
      if (event.key === "Escape") closePreview();
    };
    close.addEventListener("click", closePreview);
    overlay.addEventListener("click", (event) => {
      if (event.target === overlay) closePreview();
    });
    document.addEventListener("keydown", onKey);
  };

  const renderAttachmentPreview = () => {
    if (!attachmentPreviewList) return;
    attachmentPreviewList.replaceChildren();
    for (const [index, entry] of selectedAttachments.entries()) {
      const card = document.createElement("figure");
      card.className = "attachment-preview-card";
      const imageButton = document.createElement("button");
      imageButton.type = "button";
      imageButton.className = "attachment-preview-image-button";
      imageButton.setAttribute("aria-label", "預覽 " + entry.file.name);
      const image = document.createElement("img");
      image.src = entry.previewUrl;
      image.alt = entry.file.name;
      image.loading = "lazy";
      imageButton.append(image);
      imageButton.addEventListener("click", () => openAttachmentPreview({
        name: entry.file.name,
        url: entry.previewUrl,
      }));
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "attachment-preview-remove";
      remove.textContent = "×";
      remove.setAttribute("aria-label", "移除 " + entry.file.name);
      remove.addEventListener("click", (event) => {
        event.stopPropagation();
        URL.revokeObjectURL(entry.previewUrl);
        selectedAttachments.splice(index, 1);
        renderAttachmentPreview();
      });
      const caption = document.createElement("figcaption");
      caption.textContent = entry.file.name;
      card.append(imageButton, remove, caption);
      attachmentPreviewList.append(card);
    }
    if (attachmentStatus) {
      attachmentStatus.textContent = selectedAttachments.length
        ? "已加入 " + selectedAttachments.length + " 張圖片，可繼續拖曳或貼上。"
        : "支援 JPG、PNG、WebP、GIF。直存 J 槽可整批加入原圖。";
    }
  };

  const addAttachmentFiles = (files) => {
    if (busy) return;
    const incoming = Array.from(files || []);
    const existing = new Set(selectedAttachments.map((entry) => [entry.file.name, entry.file.size, entry.file.lastModified].join("|")));
    let rejected = 0;
    for (const file of incoming) {
      if (!file?.size || !HanPhotos.supported.test(file.type) || (!HanFolder.supported && (file.size > MAX_IMAGE_BYTES || selectedAttachments.length >= MAX_ATTACHMENTS))) {
        rejected += 1;
        continue;
      }
      const key = [file.name, file.size, file.lastModified].join("|");
      if (existing.has(key)) continue;
      existing.add(key);
      selectedAttachments.push({
        file,
        previewUrl: URL.createObjectURL(file),
      });
    }
    renderAttachmentPreview();
    if (rejected && attachmentStatus) {
      attachmentStatus.textContent = HanFolder.supported ? "部分檔案未加入，請選非空白的 JPG、PNG、WebP、GIF。" : "部分檔案未加入：只接受 JPG、PNG、WebP、GIF，最多 10 張且每張 10 MB。";
    }
  };

  const clearSelectedAttachments = () => {
    selectedAttachments.forEach((entry) => URL.revokeObjectURL(entry.previewUrl));
    selectedAttachments = [];
    renderAttachmentPreview();
  };

  const handlePaste = (event) => {
    const files = Array.from(event.clipboardData?.items || [])
      .filter((item) => item.kind === "file")
      .map((item) => item.getAsFile())
      .filter(Boolean);
    if (!files.length) return;
    event.preventDefault();
    addAttachmentFiles(files);
  };


  form.addEventListener("reset", () => { clearSelectedAttachments(); batchId = null; });
  return {
    get count() { return selectedAttachments.length; },
    lock(value) {
      busy = value;
      form.querySelector(".attachment-fieldset").disabled = value;
    },
    restore() { renderAttachmentPreview(); },
    async upload(user, customer) {
      const attachments = [];
      if (!selectedAttachments.length) return attachments;
      if(await HanFolder.configured())return HanFolder.save(customer,selectedAttachments,attachmentStatus);
      if(selectedAttachments.length>MAX_ATTACHMENTS||selectedAttachments.some(e=>e.file.size>MAX_IMAGE_BYTES))throw Error("請先連接照片資料夾。相容模式每次最多 10 張，每張 10 MB。");
      batchId ||= crypto.randomUUID();
      for (const [index, entry] of selectedAttachments.entries()) {
        const file = entry.file;
        attachmentStatus.textContent = "正在儲存圖片 " + (index + 1) + "/" + selectedAttachments.length + "…";
        const label = String(customer || "").trim().slice(0,120);
        const scope = JSON.stringify([user.uid, label, index]);
        if (scope !== entry.scope) {
          entry.scope = scope;
          entry.key = crypto.randomUUID();
          entry.saved = null;
        }
        if (!entry.saved) {
          const response = await HanPhotos.request(user, "upload", {
            customer: label, batch: batchId, slot: index, key: entry.key,
            type: file.type, data: await HanPhotos.encode(file),
          });
          const saved = { name: file.name.slice(-160), path: "drive:" + response.id,
            type: file.type, size: file.size, created_at: new Date().toISOString() };
          if (!HanPhotos.isDrive(saved)) throw Error("未收到雲端檔案編號。");
          entry.saved = saved;
        }
        attachments.push(entry.saved);
      }
      if (attachments.length) attachmentStatus.textContent = "圖片已儲存，正在儲存表單…";
      return attachments;
    },
  };
}

const HanFolder = (() => {
  const rootName = '筆記本照片暫存區';
  const supported = typeof window.showDirectoryPicker === 'function';
  const isLocal = a => /^j:客戶_[^\\/:*?"<>|\x00-\x1f]{1,80}\/HAN_[a-f0-9-]{36}\.(png|jpg|gif|webp)$/.test(a?.path);
  let root, online = false;
  function persist(value) {
    return new Promise((resolve,reject)=>{
      const req = indexedDB.open('han-photo-directory',1);
      req.onupgradeneeded = ()=>req.result.createObjectStore('folders');
      req.onerror = ()=>reject(req.error);
      req.onsuccess = ()=>{
        const db=req.result, tx=db.transaction('folders',value?'readwrite':'readonly');
        const s=tx.objectStore('folders');
        const op=value?s.put(value,'root'):s.get('root');
        tx.oncomplete=()=>{db.close();resolve(op.result)};
        tx.onabort=()=>{db.close();reject(tx.error)};
      };
    });
  }
  const mode={mode:'readwrite'};
  const ready = supported ? persist().then(h=>{if(h?.name===rootName)root=h}).catch(()=>{}) : Promise.resolve();
  async function access() {
    await ready;
    if (!root || await root.queryPermission(mode)!=='granted') throw Error('請先按「連接照片資料夾」並允許讀寫。');
    return root;
  }
  document.addEventListener('DOMContentLoaded',async()=>{
    const btn=document.querySelector('#folderConnect'), msg=document.querySelector('#folderState');
    if(!btn)return;
    if(!supported){btn.hidden=true;msg.textContent='相容模式 · 每次最多 10 張，每張 10 MB。直存 J 槽請用桌面 Chrome 或 Edge。';return}
    await ready;
    async function refresh(){
      online=!!root && await root.queryPermission(mode)==='granted';
      btn.textContent=online?'重新選擇':'連接照片資料夾';
      msg.textContent=online?'已連接筆記本照片暫存區 · 由 Google Drive 同步':'連接「筆記本照片暫存區」可直存 J 槽。未設定時沿用原上傳方式（10 張，每張 10 MB）';
      if(online)document.querySelectorAll('img[data-wait-folder]').forEach(i=>i.showThumb?.());
    }
    btn.onclick=async()=>{
      btn.disabled=true;
      try{
        if(online || !root || await root.requestPermission(mode)!=='granted'){
          const h=await window.showDirectoryPicker({id:'han-photos',...mode});
          if(h.name!==rootName)throw Error('選錯資料夾，請選「筆記本照片暫存區」。');
          if(await h.requestPermission(mode)!=='granted')throw Error('未取得讀寫權限。');
          root=h;
        }
        await refresh();
        try{await persist(root)}catch{msg.textContent='本次已連接，下次開啟請重新選擇。'}
      }catch(e){if(e.name!=='AbortError')msg.textContent=e.message+' 可改用桌面 Chrome 或 Edge。'}
      finally{btn.disabled=false}
    };
    await refresh();
    window.addEventListener('focus',()=>{if(!btn.disabled)refresh()});
  });
  async function locate(a){
    if(!isLocal(a))throw Error('圖片路徑不正確');
    const [folder,name]=a.path.slice(2).split('/');
    return {dir:await (await access()).getDirectoryHandle(folder),name};
  }
  async function read(a){
    try{
      const {dir,name}=await locate(a);
      return await (await dir.getFileHandle(name)).getFile();
    }catch(e){if(e.name==='NotFoundError')throw Error('尚未找到照片，請確認 Drive 同步後再點一次。');throw e}
  }
  async function write(dir,name,file){
    const h=await dir.getFileHandle(name,{create:true});
    await file.stream().pipeTo(await h.createWritable());
    if((await h.getFile()).size!==file.size)throw Error('圖片寫入不完整');
  }
  async function save(customer,entries,status){
    const folder='客戶_'+(Array.from(String(customer||'').replace(/[\\/:*?"<>|\x00-\x1f]/g,'_')).slice(0,40).join('').trim().replace(/[. ]+$/,'')||'未填');
    const dir=await (await access()).getDirectoryHandle(folder,{create:true});
    const list=entries.map(entry=>{
      const f=entry.file;
      if(entry.dirName!==folder){
        entry.dirName=folder;
        entry.done=false;
        entry.filename='HAN_'+crypto.randomUUID()+'.'+(f.type==='image/jpeg'?'jpg':f.type.slice(6));
      }
      return {name:f.name.slice(-160),path:'j:'+folder+'/'+entry.filename,type:f.type,size:f.size,created_at:new Date().toISOString()};
    });
    if(new Blob([JSON.stringify(list)]).size>800000)throw Error('附件清單太長，請分批送出。');
    for(const [i,e] of entries.entries()){
      if(e.done && await dir.isSameEntry(e.sourceDir))continue;
      for(let attempt=1;attempt<=3;attempt++){
        status.textContent='寫入 J 槽 '+(i+1)+' / '+entries.length+(attempt>1?' · 重試中':'');
        try{
          await write(dir,e.filename,e.file);
          e.done=true;e.sourceDir=dir;break;
        }catch(err){
          if(attempt===3||err.name==='NotAllowedError')throw Error('第 '+(i+1)+' 張未寫入，請檢查 J 槽及權限後重送。'+err.message);
          await new Promise(r=>setTimeout(r,500*attempt));
        }
      }
    }
    status.textContent='照片已寫入 J 槽，正在送出表單…';
    return list;
  }
  async function trash(a){
    const {dir,name}=await locate(a);
    const bin=await dir.getDirectoryHandle('已移除',{create:true});
    let file;
    try{file=await read(a)}catch(err){
      const saved=await (await bin.getFileHandle(name)).getFile();
      if(saved.size===a.size)return;
      throw err;
    }
    if(file.size!==a.size)throw Error('檔案大小已變更，停止移除。');
    await write(bin,name,file);
    const current=await read(a);
    if(current.lastModified!==file.lastModified||current.size!==file.size)throw Error('檔案已變更，停止移除。');
    await dir.removeEntry(name);
  }
  return {supported,isLocal,read,save,trash,async configured(){await ready;return !!root}};
})();
