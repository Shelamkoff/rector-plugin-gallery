// @ts-check
import { reportWarning } from '@shelamkoff/rector-model/shared/invokeObserver.js'
import { escapeHtml } from '@shelamkoff/rector-model/shared/sanitize/escapeHtml.js'
import { galleryDataSchema } from '@shelamkoff/rector-model/shared/blockSchemas/gallery.js'
import { sanitizeMediaUrl } from '@shelamkoff/rector-model/shared/sanitize/sanitizeUrl.js'
import { isSupportedImageFile, triggerFileInput } from '@shelamkoff/rector-model/plugins/shared/fileInput.js'
import { openImageUrlEditor } from '@shelamkoff/rector-model/plugins/shared/sourceEditor.js'
import { CSS } from './css.js'
import { uploadGalleryFiles } from './remoteUpload.js'
import { retainControlFocus } from '@shelamkoff/rector-model/plugins/shared/retainControlFocus.js'
import { beginMediaTask, cancelMediaTasks, finishMediaTask, mediaSourceItems } from '@shelamkoff/rector-model/plugins/shared/cancelMediaTasks.js'

/** @import { DataTask, PasteCapability, BlockInstanceContext, BlockPluginRuntimeContext } from '@shelamkoff/rector-model/plugin-kit/types' */
/** @import { GalleryData } from '@shelamkoff/rector-model/shared/blockSchemas/gallery.js' */
/** @import { GalleryImage, GalleryData as GalleryInput } from '@shelamkoff/rector-model/shared/blockDataTypes.js' */
/** @import { UploadFn, SourceAction } from './index.js' */

/** Resolve optional local-file code only after the existing task owns it.
 * @param {File[]} files
 * @param {(images: Omit<GalleryImage, 'id'>[]) => void} onAdded
 * @param {AbortSignal} signal
 * @param {Document} ownerDocument
 * @param {UploadFn | undefined} uploadFile
 */
async function resolveGalleryFiles(files,onAdded,signal,ownerDocument,uploadFile){
  if(signal.aborted||!files.length)return
  if(uploadFile)return uploadGalleryFiles(uploadFile,files,onAdded,signal,ownerDocument)
  const {GalleryUploader}=await import('./uploader.js')
  return new GalleryUploader({}).handle(files,onAdded,signal,ownerDocument)
}

/** @param {UploadFn | undefined} uploadFile */
export function createGalleryPaste(uploadFile) {
  return Object.freeze(/** @satisfies {PasteCapability<GalleryInput>} */ ({
    accepts(input){return input.kind==='file'&&isSupportedImageFile(input.file)},
    async resolve(input,context){
      if(input.kind!=='file'||!isSupportedImageFile(input.file))return null
      if(context.signal.aborted)return null
      const box={images:/** @type {Array<{url:string,caption:string}>} */([])}
      await resolveGalleryFiles([input.file],images=>{box.images=images},context.signal,context.ownerDocument,uploadFile)
      if(context.signal.aborted||box.images.length===0)return null
      return {
        kind:/** @type {'block'} */('block'),
        data:{
          ...galleryDataSchema.createDefault(),
          images:box.images.map(image=>({
            id:context.createId('image'),
            url:image.url,
            caption:image.caption,
          })),
        },
      }
    },
  }))
}

/**
 * Keep the file picker, source commands and their pending batches alive across layout changes.
 * @param {HTMLElement} wrapper
 * @param {BlockInstanceContext<GalleryData>} context
 * @param {BlockPluginRuntimeContext} runtimeContext
 * @param {UploadFn | undefined} uploadFile
 * @param {() => boolean} unavailable
 */
export function createGallerySources(wrapper, context, runtimeContext, uploadFile, unavailable) {
  const document = context.ownerDocument
  /** @type {Set<DataTask<GalleryData>>} */
  const tasks=new Set()
  const syncLoading=()=>wrapper.classList.toggle(CSS.loading,tasks.size>0)
  /**
   * @param {readonly {url:string, id?:string, caption?:string, alt?:string}[]} images
   * @param {DataTask<GalleryData> | null} [task]
   */
  const addImages=(images,task=null)=>{
    const active=()=>!unavailable()&&!task?.signal.aborted
    if(!active())return false
    /** @type {{id:string | null, url:string, caption:string}[]} */
    const safe=[]
    // A library entry can close the editor while exposing its metadata.
    for(const image of mediaSourceItems(images,active)){
      const url=sanitizeMediaUrl(image?.url||'')
      if(!active())return false
      if(!url)continue
      const id=image.id
      if(!active())return false
      let caption=image.caption
      if(!active())return false
      if(typeof caption!=='string'){
        const alt=image.alt
        caption=typeof alt==='string'?escapeHtml(alt):''
      }
      safe.push({
        id:typeof id==='string'&&id?id:null,
        url,
        caption,
      })
    }
    if(!active()||!safe.length)return false
    /** @param {Readonly<GalleryData>} current */
    const producer=current=>({
      ...current,
      images:[
        ...current.images,
        ...safe.map(image=>({
          ...image,
          id:image.id??context.createId('image'),
        })),
      ],
    })
    if(task)return retainControlFocus(wrapper,()=>task.commit(producer))
    retainControlFocus(wrapper,()=>context.updateData(producer))
    return true
  }

  /**
   * File uploads publish from their existing callback. Library actions return a batch.
   * Start both immediately so the file picker keeps its native event timing.
   * @param {string} message
   * @param {(task: DataTask<GalleryData>) => Promise<void> | ReturnType<SourceAction['handler']>} start
   */
  async function runSource(message, start) {
    const task = beginMediaTask(context, tasks, syncLoading)
    if (!task) return
    try {
      const result = await start(task)
      if (!task.signal.aborted && Array.isArray(result)) addImages(result, task)
    } catch (error) {
      if (!task.signal.aborted) reportWarning(message, error)
    } finally {
      finishMediaTask(tasks, task, syncLoading)
    }
  }

  /** @param {File[]} files */
  function resolveFiles(files) {
    if (unavailable()) return
    const accepted = files.filter(isSupportedImageFile)
    if (!accepted.length) return
    return runSource('[Gallery] Upload failed', task => resolveGalleryFiles(accepted, images => {
      if (!task.signal.aborted) addImages(images, task)
    }, task.signal, document, uploadFile))
  }

  /** @param {Readonly<SourceAction>} action */
  function runAction(action) {
    if (unavailable()) return
    return runSource('[Gallery] Source action failed', task => action.handler({ signal: task.signal }))
  }

  const chooseFiles=()=>{
    if(unavailable())return
    triggerFileInput({
      ownerDocument:document,
      accept:'image/*',
      multiple:true,
      signal:context.signal,
      onFiles:files=>void resolveFiles([...files]),
    })
  }

  const addUrl=()=>{
    if(unavailable())return
    openImageUrlEditor(wrapper, context.signal, runtimeContext, 'Enter a valid image URL.',
      url => addImages([{ url, caption: '' }]))
  }

  return {
    addUrl, chooseFiles, resolveFiles, runAction, syncLoading,
    cancel() { cancelMediaTasks(tasks, syncLoading) },
  }
}
