// @ts-check
import { mediaLabel } from '@shelamkoff/rector-model/shared/mediaLabel.js'
import { setSafeUrlAttribute, setSanitizedHtml } from '@shelamkoff/rector-model/plugin-kit/index.js'
import { insertTrustedHtml } from '@shelamkoff/rector-model/shared/sanitize/sanitizeHtml.js'
import { CSS } from './css.js'
import { ICON_TRASH } from './icons.js'
import { applyGalleryStyles, gallerySlotCount, autoGalleryLayout, watchAutoGalleryLayout } from '@shelamkoff/rector-model/shared/galleryLayout.js'
import { retainControlFocus } from '@shelamkoff/rector-model/plugins/shared/retainControlFocus.js'

/** @import { BlockInstanceContext, BlockPluginRuntimeContext, EditableField } from '@shelamkoff/rector-model/plugin-kit/types' */
/** @import { GalleryData } from '@shelamkoff/rector-model/shared/blockSchemas/gallery.js' */
/** @import { GalleryImage } from '@shelamkoff/rector-model/shared/blockDataTypes.js' */

/**
 * The grid and overflow share a drag operation and the same set of editable captions.
 * @param {HTMLElement} wrapper
 * @param {BlockInstanceContext<GalleryData>} context
 * @param {BlockPluginRuntimeContext} runtimeContext
 * @param {{readonly count: number, readonly readOnly: boolean, readonly dead: boolean, clearImages(signal: AbortSignal): void, unavailable(): boolean}} state
 */
export function createGalleryItems(wrapper, context, runtimeContext, state) {
  const document = context.ownerDocument
  /** @typedef {{id:string,caption:HTMLDivElement,image:HTMLImageElement,slot:HTMLDivElement,parent:HTMLElement,signal:AbortSignal}} CaptionView */
  /** @type {Map<string, CaptionView>} */
  const captionFields=new Map()
  /** @type {HTMLDivElement | null} */
  let activeGrid = null
  /** @type {(() => void) | null} */
  let refreshSpacing = null
  /** @type {string | null} */
  let dragId=null
  const clearDrag=()=>{
    dragId=null
    wrapper.querySelectorAll('.'+CSS.itemDragging+',.'+CSS.slotOver+',.'+CSS.overflowItemOver)
      .forEach(element=>element.classList.remove(CSS.itemDragging,CSS.slotOver,CSS.overflowItemOver))
  }

  /** @param {CaptionView} view */
  const ownsCaptionImage=view=>{
    if(!view||captionFields.get(view.id)!==view||state.dead||context.signal.aborted||view.signal.aborted
      ||view.caption.parentNode!==view.slot||view.image.parentNode!==view.slot
      ||view.parent.parentNode!==wrapper)return false
    // Masonry may add ordinary layout wrappers. Keep the original
    // caption/image/slot/grid identities; neither a CSS class nor a
    // newly observed parent grants ownership. Core separately proves
    // the completed field's exact block and authoring-owner lease.
    for(let parent=view.slot.parentElement;parent!==view.parent;parent=parent.parentElement){
      if(!parent||parent.hasAttribute('contenteditable')||parent.hasAttribute('data-inline-plugin')
        ||parent.hasAttribute('data-block-id')||parent.matches(
          'button,input,textarea,select,option,[role="button"],[role="menuitem"],[role="option"],'
            +'[role="textbox"],[role="combobox"],[role="listbox"]',
        ))return false
    }
    return true
  }
  /** @param {CaptionView} view */
  const updateAlternativeText=view=>{
    if(!ownsCaptionImage(view))return
    const alt=mediaLabel(view.caption).trim()
    if(ownsCaptionImage(view))view.image.alt=alt
  }

  /** @type {typeof context.updateData} */
  const updateData=producer=>retainControlFocus(wrapper,()=>context.updateData(producer))
  /** @param {number} from @param {number} to */
  const move=(from,to)=>{
    if(state.unavailable()||to<0||to>=state.count||from===to)return
    updateData(current=>{
      const images = [...current.images]
      const [item]=images.splice(from,1)
      if(item)images.splice(to,0,item)
      return {...current,images}
    })
  }

  // DOM controls are recreated by project(); bind their listeners to
  // the per-view controller, not to the whole block's lifetime.
  /** @param {GalleryImage} image @param {number} index @param {HTMLElement} parent @param {AbortSignal} signal */
  function renderImage(image, index, parent, signal) {
    const slot=document.createElement('div')
    slot.className=CSS.slot+' '+CSS.slotFilled
    slot.dataset.imageId=image.id
    slot.draggable=!state.readOnly

    const img=document.createElement('img')
    img.className=CSS.slotImg
    setSafeUrlAttribute(img,'src',image.url,'media')
    img.draggable=false

    const caption=document.createElement('div')
    caption.className=CSS.slotCaption
    caption.contentEditable=state.readOnly?'false':'true'
    caption.dataset.imageId=image.id
    caption.setAttribute('data-oe-document-input','text')
    if(image.caption)setSanitizedHtml(caption,image.caption)
    caption.dataset.placeholder=runtimeContext.t('caption','Caption')
    caption.addEventListener('keydown',event=>{
      if(event.defaultPrevented||event.isComposing||event.keyCode===229)return
      if(event.key==='Enter'){
        event.preventDefault()
        event.stopPropagation()
        caption.blur()
        wrapper.focus()
      }else if(event.key==='Backspace'&&!caption.textContent?.trim()){
        event.preventDefault()
        event.stopPropagation()
      }
    },{signal})
    const view={id:image.id,caption,image:img,slot,parent,signal}
    captionFields.set(image.id,view)
    slot.append(img,caption)

    bindDrag(slot, image.id, caption, signal)

    if(!state.readOnly){
      const remove=document.createElement('button')
      remove.type='button'
      remove.className=CSS.slotRemove
      remove.title=runtimeContext.t('delete','Delete')
      remove.setAttribute('aria-label',remove.title)
      insertTrustedHtml(remove,'afterbegin',ICON_TRASH)
      remove.addEventListener('click',()=>{
        if (state.unavailable()) return
        if (state.count === 1) return state.clearImages(signal)
        updateData(current=>({...current,images:current.images.filter(item=>item.id!==image.id)}))
      },{signal})

      slot.append(remove, moveButton(index, -1, signal), moveButton(index, 1, signal))
    }
    return slot
  }

  /** @param {number} index @param {number} step @param {AbortSignal} signal */
  function moveButton(index, step, signal) {
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'oe-gallery__slot-move oe-gallery__slot-move--' + (step < 0 ? 'backward' : 'forward')
    button.textContent = step < 0 ? '←' : '→'
    button.disabled = index + step < 0 || index + step >= state.count
    button.addEventListener('click', () => move(index, index + step), { signal })
    return button
  }

  /** @param {HTMLElement} slot @param {string} id @param {HTMLElement} caption @param {AbortSignal} signal */
  function bindDrag(slot, id, caption, signal) {
    /** @param {DragEvent} event */
    const canDrop = event => !state.unavailable() && dragId && dragId !== id && !event.dataTransfer?.types.includes('Files')
    slot.addEventListener('dragstart',event=>{
      if(state.unavailable()||document.activeElement===caption){event.preventDefault();return}
      dragId=id
      slot.classList.add(CSS.itemDragging)
      if(event.dataTransfer){
        event.dataTransfer.effectAllowed='move'
        event.dataTransfer.setData('text/plain',id)
      }
    },{signal})
    slot.addEventListener('dragend',clearDrag,{signal})
    slot.addEventListener('dragover',event=>{
      if (!canDrop(event)) return
      event.preventDefault()
      event.stopPropagation()
      slot.classList.add(slot.classList.contains(CSS.overflowItem)?CSS.overflowItemOver:CSS.slotOver)
    },{signal})
    slot.addEventListener('dragleave',()=>slot.classList.remove(CSS.slotOver,CSS.overflowItemOver),{signal})
    slot.addEventListener('drop',event=>{
      if (!canDrop(event)) return
      event.preventDefault()
      event.stopPropagation()
      const from=dragId
      dragId=null
      // Reordering replaces every caption. Keep native keyboard
      // ownership on the retained wrapper, so drop cannot strand
      // subsequent Undo/Redo on body when the old caption detaches.
      wrapper.focus({preventScroll:true})
      if (signal.aborted || state.unavailable()) return
      context.updateData(current=>{
        const images=[...current.images]
        const start=images.findIndex(item=>item.id===from)
        const end=images.findIndex(item=>item.id===id)
        if(start<0||end<0)return current
        ;[images[start],images[end]]=[images[end],images[start]]
        return {...current,images}
      })
    },{signal})
  }

  /**
   * @param {GalleryData} data
   * @param {AbortSignal} viewSignal
   * @param {(element: HTMLElement) => void} appendProjection
   * @param {() => void} chooseFiles
   */
  function mount(data, viewSignal, appendProjection, chooseFiles) {
    const grid=document.createElement('div')
    const count=data.layout==='auto'?Math.min(data.images.length,6):gallerySlotCount(data.layout)
    const layout=data.layout==='auto'?autoGalleryLayout(count):data.layout
    grid.className=CSS.grid+' eg--'+layout
    const visible=data.images.slice(0,count)
    const slots=visible.map((image,index)=>renderImage(image,index,grid,viewSignal))
    slots.forEach(slot=>grid.appendChild(slot))
    if(Number.isFinite(count)&&data.layout!=='auto'){
      for(let index=visible.length;index<count;index++){
        const empty=document.createElement('button')
        empty.type='button'
        empty.className=CSS.slot+' '+CSS.slotEmpty
        empty.textContent='+'
        empty.disabled=state.readOnly
        empty.setAttribute('aria-label',runtimeContext.t('add','Add images'))
        empty.addEventListener('click',chooseFiles,{signal:viewSignal})
        grid.appendChild(empty)
      }
    }
    activeGrid = grid
    applyGalleryStyles(grid, data.styles, slots)
    appendProjection(grid)
    if(data.layout==='masonry'){
      // Layout already waits for connected, measurable output. Load it
      // within this view's existing lease; a retired grid cannot start.
      void import('../../shared/galleryMasonry.js').then(({mountGalleryMasonry})=>{
        const current = () => !viewSignal.aborted && activeGrid === grid && grid.parentNode === wrapper
        if (!current()) return
        const mountLayout = () => mountGalleryMasonry(grid, slots, { signal: viewSignal })
        let layout = mountLayout()
        refreshSpacing = () => {
          // A pending mount reads the latest gap on its first measurement.
          // An active one owns the slots until its append has settled.
          if (!layout.instance) return
          const previous = layout
          void previous.ready.then(instance => {
            if (!instance || previous !== layout || !current() || !slots.every(slot => grid.contains(slot))) return
            // Older compatible Masonry versions have no in-place gap update.
            if (previous.refreshGap()) return
            previous.destroy()
            if (current()) layout = mountLayout()
          }).catch(() => {
            if (current()) grid.classList.add('eg--masonry-fallback')
          })
        }
      }).catch(()=>{
        if(!viewSignal.aborted)grid.classList.add('eg--masonry-fallback')
      })
    }
    if (data.layout === 'auto' && visible.length > 2) {
      watchAutoGalleryLayout(grid, slots, viewSignal)
    }
    if(data.images.length>visible.length){
      const overflow=document.createElement('div')
      overflow.className=CSS.overflow
      data.images.slice(visible.length).forEach((image,index)=>{
        const item=renderImage(image,visible.length+index,overflow,viewSignal)
        item.classList.add(CSS.overflowItem)
        overflow.appendChild(item)
      })
      appendProjection(overflow)
    }
  }

  return {
    mount,
    endDrag() { if (dragId) clearDrag() },
    /** @param {GalleryData['styles']} styles */
    updateStyles(styles) {
      if (activeGrid?.parentNode !== wrapper) return
      const slots = []
      for (const view of captionFields.values()) {
        if (view.parent === activeGrid && ownsCaptionImage(view)) slots.push(view.slot)
      }
      const gap = activeGrid.style.gap
      // An active masonry layout owns its measured height.
      const gridStyles = activeGrid.classList.contains('masonry-container')
        ? { ...styles, height: activeGrid.style.height } : styles
      applyGalleryStyles(activeGrid, gridStyles, slots)
      if (activeGrid.style.gap !== gap) refreshSpacing?.()
    },
    reset() {
      activeGrid = null
      refreshSpacing = null
      dragId = null
      captionFields.clear()
    },
    /** @param {GalleryImage[]} images */
    read(images) {
      return images.map(image => ({
        ...image,
        caption: captionFields.get(image.id)?.caption.innerHTML.trim() ?? image.caption,
      }))
    },
    /** @param {GalleryImage[]} images */
    fields(images) {
      return Object.freeze(images.flatMap(image => {
        const element = captionFields.get(image.id)?.caption
        return element ? [Object.freeze({
          key: 'image:' + image.id + ':caption',
          element,
          mode: /** @type {'rich-text'} */ ('rich-text'),
        })] : []
      }))
    },
    /** @param {EditableField} field */
    afterProjection(field){
      const id=field.key.slice('image:'.length,-':caption'.length)
      const view=captionFields.get(id)
      if(!view||field.key!=='image:'+view.id+':caption'||field.element!==view.caption||field.mode!=='rich-text')return
      updateAlternativeText(view)
    },
    /** @param {string} id */
    focus(id) {
      const field = captionFields.get(id)?.caption ?? wrapper
      field.focus()
    },
  }
}

