// @ts-check
import { sourcePluginOptions } from '@shelamkoff/rector-model/plugins/shared/configRecords.js'
import { insertTrustedHtml } from '@shelamkoff/rector-model/shared/sanitize/sanitizeHtml.js'
import { galleryDataSchema } from '@shelamkoff/rector-model/shared/blockSchemas/gallery.js'
import { closeFileInputs } from '@shelamkoff/rector-model/plugins/shared/fileInput.js'
import { cancelMediaForRemoval } from '@shelamkoff/rector-model/plugins/shared/cancelMediaTasks.js'
import { closeSourceEditor, preloadSourceEditor } from '@shelamkoff/rector-model/plugins/shared/sourceEditor.js'
import { mountSettingsForm } from '@shelamkoff/rector-model/plugins/shared/settingsDrawer.js'
import { createMediaDropzone } from '@shelamkoff/rector-model/plugins/shared/mediaDropzone.js'
import { CSS } from './css.js'
import { ICON, ICON_SETTINGS, ICON_ADD_IMAGE, ICON_CHEVRON_RIGHT, ICON_BACK, ICON_UPLOAD, ICON_URL, ICON_TRASH } from './icons.js'
import { createTextSelectionSlice } from '@shelamkoff/rector-model/plugins/shared/textSelectionSlice.js'
import { createTextClipboardSlice } from '@shelamkoff/rector-model/plugins/shared/textClipboardSlice.js'
import { retainControlFocus } from '@shelamkoff/rector-model/plugins/shared/retainControlFocus.js'
import { createSettingsDrawer } from '../shared/settingsDrawer.js'
import { createGalleryItems } from './items.js'
import { applyGalleryStyles } from '@shelamkoff/rector-model/shared/galleryLayout.js'
import { createGalleryPaste, createGallerySources } from './sources.js'

/** @import { BlockPluginRuntime, BlockPluginRuntimeContext, BlockInstance, BlockInstanceContext, ConversionCapability, SettingsPanelContext } from '@shelamkoff/rector-model/plugin-kit/types' */
/** @import { GalleryData } from '@shelamkoff/rector-model/shared/blockSchemas/gallery.js' */
/** @import { GalleryData as GalleryInput } from '@shelamkoff/rector-model/shared/blockDataTypes.js' */

const editorStyles=new URL('./gallery.css?no-inline', import.meta.url).href
const sourceEditorStyles=new URL('../shared/sourceEditor.css?no-inline', import.meta.url).href

/**
 * @typedef {(file:File,context:{signal:AbortSignal})=>Promise<{url:string,alt?:string}>} UploadFn
 * @typedef {{label:string,icon?:string,handler:(context:{signal:AbortSignal})=>Promise<Array<{url:string,alt?:string}>|null>}} SourceAction
 */

/** @param {HTMLElement} container
 * @param {SettingsPanelContext<GalleryData>} context
 * @param {import('./settings.js').GallerySettingsOptions} options */
function mountGallerySettings(container, context, options) {
  mountSettingsForm(container, {
    signal: options.signal,
    keepWrapper: true,
    t: label => context.t(label),
    module: import('./settings.js'),
    render: ({ renderGallerySettings }) => renderGallerySettings(context, options),
  })
}

/**
 * Create an immutable Gallery block definition with stable image identities and optional upload/source actions.
 * @param {{uploadFile?:UploadFn,actions?:SourceAction[],injectStyles?:boolean,css?:string}} [config]
 * @returns {import('@shelamkoff/rector-model/plugin-kit/types').BlockPluginDefinition<any>}
 */
export function createGalleryPlugin(config={}){
  if(!config||typeof config!=='object'||Array.isArray(config))throw new TypeError('Gallery configuration must be an object')
  const { snapshot, styles } = sourcePluginOptions(config, [editorStyles, sourceEditorStyles])

  const capabilities=Object.freeze({
    selectionSlice:createTextSelectionSlice(galleryDataSchema),
    clipboard:createTextClipboardSlice(galleryDataSchema),
    empty:Object.freeze({isEmpty:(/** @type {Readonly<GalleryData>} */ data)=>data.images.length===0}),
    conversion:Object.freeze(/** @satisfies {ConversionCapability<GalleryInput>} */ ({
      selectionMode:'single',
      export:data=>({kind:'rich-text',data:{text:data.images.map(image=>image.caption).filter(Boolean).join('<br>')}}),
      // Captions can be exported, but text cannot create media assets.
      canImport:()=>false,
      import(){return galleryDataSchema.createDefault()},
    })),
    paste: createGalleryPaste(snapshot.uploadFile),
  })

  return Object.freeze({
    type:'gallery',
    label:Object.freeze({key:'title',fallback:'Gallery'}),
    icon:ICON,
    styles,
    schema:galleryDataSchema,
    capabilities,
    /**
     * @param {BlockPluginRuntimeContext} runtimeContext
     * @returns {BlockPluginRuntime<GalleryData>}
     */
    setup(runtimeContext){
      let destroyed=false
      return {
        create(initial,context){
          if(destroyed)throw new Error('Gallery runtime is destroyed')
          return createGalleryBlock(initial, context, runtimeContext, snapshot, () => destroyed)
        },
        destroy(){destroyed=true},
      }
    },
  })
}

/**
 * @param {Readonly<GalleryData>} initial
 * @param {BlockInstanceContext<GalleryData>} context
 * @param {BlockPluginRuntimeContext} runtimeContext
 * @param {{ uploadFile?: UploadFn, actions: readonly SourceAction[] }} snapshot
 * @param {() => boolean} isDestroyed
 * @returns {BlockInstance<GalleryData>}
 */
function createGalleryBlock(initial, context, runtimeContext, snapshot, isDestroyed) {
  const document=context.ownerDocument
  const wrapper=document.createElement('div')
  wrapper.className=CSS.wrapper
  wrapper.contentEditable='false'
  wrapper.tabIndex=-1

  let data=cloneData(initial)
  let readOnly=context.isReadOnly()
  let dead=false
  const actions=document.createElement('div')
  actions.className=CSS.actions+' oe-plugin-controls'

  /** @param {string} [extra] */
  function actionButton(extra = '') {
    const button = document.createElement('button')
    button.type = 'button'
    button.className = CSS.actionBtn + ' oe-plugin-action' + extra
    return button
  }

  const settings = actionButton(' ' + CSS.settingsTrigger)
  settings.setAttribute('aria-haspopup','dialog')
  settings.setAttribute('aria-expanded','false')
  insertTrustedHtml(settings,'afterbegin',ICON_SETTINGS)
  settings.querySelector('svg')?.setAttribute('aria-hidden','true')
  settings.append(document.createTextNode(runtimeContext.t('settings','Settings')))
  actions.append(settings)
  /** @type {ReturnType<typeof createSettingsDrawer> | null} */
  let drawer=null
  let applyingSettings=false
  const preloadEditors=()=>{if(!readOnly)preloadSourceEditor(wrapper,context.signal,['url'])}
  /** @type {AbortController} */
  let viewController
  const unavailable = () => isDestroyed() || dead || readOnly || context.signal.aborted || context.isReadOnly()
  const sources = createGallerySources(wrapper, context, runtimeContext, snapshot.uploadFile, unavailable)
  const { chooseFiles, addUrl, runAction } = sources
  /** @param {AbortSignal} viewSignal */
  function clearImages(viewSignal) {
    if (!cancelMediaForRemoval(context, viewSignal, sources)) return
    retainControlFocus(wrapper,()=>context.updateData(current=>({...current,images:[]})))
  }
  const items = createGalleryItems(wrapper, context, runtimeContext, {
    clearImages, unavailable,
    get count() { return data.images.length },
    get readOnly() { return readOnly },
    get dead() { return dead },
  })

  settings.addEventListener('mousedown',event=>{
    // On touch, moving focus can move the block toolbar before click arrives.
    if(event.button===0)event.preventDefault()
  },{signal:context.signal})
  settings.addEventListener('click',()=>{
    if(unavailable()||settings.parentNode!==actions||actions.parentNode!==wrapper)return
    if(drawer){drawer.close();return}
    const surface=createSettingsDrawer({
      wrapper,trigger:settings,signal:context.signal,
      title:runtimeContext.t('settingsTitle','Gallery settings'),
      closeLabel:runtimeContext.t('closeSettings','Close settings'),
      onClose(){if(drawer===surface)drawer=null},
    })
    surface.element.classList.add(CSS.settingsDrawer)
    drawer=surface
    mountGallerySettings(surface.content, {
      ownerDocument:document,
      getData:()=>context.getData(),
      t:label=>runtimeContext.t(label.key,label.fallback),
      updateData:producer=>{
        if(surface.signal.aborted||drawer!==surface||unavailable())return
        applyingSettings=true
        try { return context.updateData(producer) }
        finally { applyingSettings=false }
      },
    },{signal:surface.signal})
    surface.open()
  },{signal:context.signal})

  /** @param {AbortSignal} viewSignal */
  function renderActions(viewSignal) {
    const mainView=document.createElement('div')
    mainView.className=CSS.actionsView
    const sourceView=document.createElement('div')
    sourceView.className=CSS.actionsView
    sourceView.hidden=true
    /** @param {boolean} open */
    const showSources=open=>{mainView.hidden=open;sourceView.hidden=!open}
    /** @param {string} label @param {string | undefined} icon @param {() => void} callback */
    const sourceButton=(label,icon,callback)=>{
      const button = actionButton()
      if(icon)insertTrustedHtml(button,'afterbegin',icon)
      button.append(document.createTextNode(label))
      button.addEventListener('click',()=>{if(!unavailable()){showSources(false);callback()}},{signal:viewSignal})
      return button
    }
    sourceView.append(
      sourceButton(runtimeContext.t('back','Back'),ICON_BACK,()=>{}),
      sourceButton(runtimeContext.t('upload','Upload'),ICON_UPLOAD,chooseFiles),
    )
    const add = actionButton()
    insertTrustedHtml(add,'afterbegin',ICON_ADD_IMAGE)
    add.append(document.createTextNode(runtimeContext.t('addMore','Add')))
    insertTrustedHtml(add,'beforeend',ICON_CHEVRON_RIGHT)
    add.addEventListener('click',()=>{if(!unavailable())showSources(true)},{signal:viewSignal})
    mainView.appendChild(add)
    const clear = actionButton(' oe-plugin-action--danger ' + CSS.actionBtnDanger)
    clear.classList.add('oe-action-btn--icon')
    clear.title=runtimeContext.t('deleteAll','Delete all')
    clear.setAttribute('aria-label',clear.title)
    insertTrustedHtml(clear,'afterbegin',ICON_TRASH)
    clear.addEventListener('click',()=>clearImages(viewSignal),{signal:viewSignal})
    mainView.appendChild(clear)
    for (const action of snapshot.actions) {
      sourceView.appendChild(sourceButton(action.label, action.icon, () => void runAction(action)))
    }
    sourceView.appendChild(sourceButton('URL', ICON_URL, addUrl))
    actions.append(mainView, sourceView)
  }

  function applyStyles() {
    applyGalleryStyles(wrapper, data.styles, [wrapper])
  }

  /** @param {HTMLElement} element */
  const appendProjection=element=>wrapper.insertBefore(element,actions.parentNode===wrapper?actions:null)
  /** @param {Readonly<GalleryData>} next */
  const project=next=>{
    viewController?.abort()
    const Ctor=document.defaultView?.AbortController??AbortController
    viewController=new Ctor()
    const viewSignal=viewController.signal
    data=cloneData(next)
    items.reset()
    for(const child of [...wrapper.children]){
      if(child!==actions&&child!==drawer?.element)child.remove()
    }
    for(const child of [...actions.children]){
      if(child!==settings)child.remove()
    }
    if(readOnly)actions.remove()
    else if(actions.parentNode!==wrapper)wrapper.appendChild(actions)
    wrapper.className=CSS.wrapper+(data.images.length?' '+CSS.filled:'')
    sources.syncLoading()
    wrapper.dataset.layout=data.layout
    applyStyles()

    if(!data.images.length){
      const empty=createMediaDropzone({ownerDocument:document,prefix:'oe-gallery',icon:ICON,
        uploadText:runtimeContext.t('dropzoneUpload','Upload'),afterText:runtimeContext.t('dropzoneText','images from your device or drag and drop them here'),
        urlPrefix:runtimeContext.t('dropzoneUrlPrefix','or'),emptyText:runtimeContext.t('emptyReadonly','No images'),readOnly,signal:viewSignal,
        onUpload:chooseFiles,inlineActions:[{label:runtimeContext.t('dropzoneUrl','Insert URL'),onSelect:addUrl}],
        actions:snapshot.actions.map(action=>({...action,onSelect:()=>void runAction(action)})),
      })
      appendProjection(empty)
    } else {
      items.mount(data, viewSignal, appendProjection, chooseFiles)
      if (!readOnly) renderActions(viewSignal)
    }
    preloadEditors()
  }

  wrapper.addEventListener('dragover',event=>{
    if(unavailable()||!event.dataTransfer?.types.includes('Files'))return
    // A foreign file drag supersedes any previous image reorder even
    // when caption projection retained its source and no dragend ran.
    items.endDrag()
    event.preventDefault()
    if(event.dataTransfer)event.dataTransfer.dropEffect='copy'
  },{signal:context.signal})
  wrapper.addEventListener('drop',event=>{
    if(unavailable()||!event.dataTransfer?.files.length)return
    items.endDrag()
    event.preventDefault();event.stopPropagation()
    void sources.resolveFiles([...event.dataTransfer.files])
  },{signal:context.signal})

  project(data)

  return {
    element:wrapper,
    read: () => cloneData(data, items.read(data.images)),
    update(next){
      if(dead)return
      // Core projects changed canonical captions into these exact
      // rich fields. Preserve their hosts and the untouched siblings
      // while media identities and the surrounding view stay stable.
      const sameImages=next.images.length===data.images.length
        &&next.images.every((image,index)=>{
          const projected=data.images[index]
          return image.id===projected.id&&image.url===projected.url
        })
      const sameOptions=JSON.stringify(next.options)===JSON.stringify(data.options)
      const sameLayout=next.layout===data.layout
      if(!applyingSettings)drawer?.close()
      if(sameImages&&sameOptions&&sameLayout){
        const previous = data.styles
        data=cloneData(next)
        if (previous.gap !== data.styles.gap || previous.height !== data.styles.height
          || previous.borderRadius !== data.styles.borderRadius) {
          applyStyles()
          items.updateStyles(data.styles)
        }
        return
      }
      project(next)
    },
    editableFields: () => items.fields(data.images),
    afterProjection: items.afterProjection,
    setReadOnly(value){
      readOnly=value
      if(readOnly){
        drawer?.close()
        closeFileInputs(context.signal)
        closeSourceEditor(wrapper)
      }
      // A native source edit may have advanced canonical data without
      // updating this instance's cached model to preserve the caret.
      project(context.getData())
    },
    focus(target){
      if(dead||readOnly)return
      const id=target?.fieldKey?.match(/^image:(.+):caption$/)?.[1]??data.images[0]?.id
      items.focus(id)
    },
    destroy() {
      dead = true
      drawer?.close()
      viewController?.abort()
      sources.cancel()
      items.reset()
    },
  }
}

/** @param {Readonly<GalleryData>} data */
function cloneData(data, images = data.images.map(image => ({ ...image }))) {
  return {
    images,
    layout:data.layout,
    styles:{...data.styles},
    options:{...data.options},
  }
}
