import test from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate as settle } from 'node:timers/promises'
import { JSDOM } from 'jsdom'
import { createEditor } from '@shelamkoff/rector-core'
import { createGalleryPlugin } from '@shelamkoff/rector-plugin-gallery'

function gallery(t, count, options = {}) {
  const { window } = new JSDOM('<main></main>', { url: 'https://example.test/', pretendToBeVisual: true })
  const { document } = window
  const holder = document.querySelector('main')
  const plugin = createGalleryPlugin({ injectStyles: false, ...options })
  const images = Array.from({ length: count }, (_, i) => ({
    id: 'img' + i, url: '/' + i + '.jpg', caption: 'Photo ' + i,
  }))
  const editor = createEditor({
    holder, plugins: [plugin], injectStyles: false,
    locale: { 'plugin.gallery.title': 'Gallery' },
    data: { version: '2.0.0', blocks: [{ id: 'g', type: 'gallery', ...plugin.schema.encode({ images }) }] },
  })
  t.after(() => { editor.destroy(); window.close() })
  const root = holder.querySelector('.oe-gallery')
  const click = label => {
    const button = [...root.querySelectorAll('button')].find(item => item.textContent.trim() === label)
    assert.ok(button && !button.closest('[hidden]'), 'Visible button ' + label)
    button.click()
  }
  return { window, root, editor, click, saved: () => editor.save().blocks[0].data }
}

test('library results cannot cross a read-only interval or keep the gallery busy', async t => {
  const pending = []
  const { root, click, editor, saved } = gallery(t, 0, {
    actions: [{ label: 'Library', handler: ({ signal }) => new Promise(resolve => pending.push({ resolve, signal })) }],
  })
  click('Library')
  assert.equal(pending.length, 1)
  editor.setReadOnly(true)
  assert.equal(pending[0].signal.aborted, true)
  assert.equal(root.classList.contains('oe-gallery--loading'), false)
  editor.setReadOnly(false)
  pending[0].resolve([{ url: '/old.jpg' }])
  await settle()
  assert.deepEqual(saved().images, [])
  assert.equal(editor.canUndo, false)
  click('Library')
  pending[1].resolve([{ url: '/new.jpg', alt: 'A & B' }])
  await settle()
  assert.deepEqual(saved().images.map(({ url, caption }) => [url, caption]), [['/new.jpg', 'A &amp; B']])
  assert.equal(root.querySelector('img').alt, 'A & B')
  assert.equal(editor.undo(), true)
  assert.deepEqual(saved().images, [])
})

test('the drawer rejects sub-millisecond playback without losing a valid interval or focus', { timeout: 5000 }, async t => {
  const { window, root, saved } = gallery(t, 3)
  const { document } = window
  const failures = []
  window.addEventListener('error', event => { failures.push(event.message); event.preventDefault() })
  const interval = () => document.querySelector('.oe-gallery__style-form input[type=number]')
  const ready = new Promise(resolve => {
    const observer = new window.MutationObserver(() => {
      if (interval()) { observer.disconnect(); resolve() }
    })
    observer.observe(document.body, { childList: true, subtree: true })
    t.after(() => observer.disconnect())
  })
  root.querySelector('.oe-gallery__settings-trigger').click()
  await ready
  const change = value => {
    const input = interval()
    input.focus()
    input.value = value
    input.dispatchEvent(new window.Event('change', { bubbles: true }))
  }
  change('2500')
  assert.equal(saved().options.autoplayInterval, 2500)
  change('0.5')
  assert.deepEqual(failures, [])
  assert.equal(saved().options.autoplayInterval, 2500)
  assert.equal(interval().value, '2500')
  assert.equal(document.activeElement, interval())
  change('')
  assert.equal(Object.hasOwn(saved().options, 'autoplayInterval'), false)
})

test('multiple selection imports images once and retires the native picker before upload', async t => {
  const calls = []
  const { window, click, saved, editor } = gallery(t, 1, {
    async uploadFile(file) {
      calls.push(file.name)
      assert.equal(window.document.querySelector('input[type=file]'), null)
      return { url: '/images/' + file.name, alt: file.name }
    },
  })
  const choose = () => {
    click('Add')
    click('Upload')
    const picker = window.document.querySelector('input[type=file]')
    assert.equal(picker.multiple, true)
    assert.equal(picker.accept, 'image/*')
    return picker
  }
  const pick = element => {
    Object.defineProperty(element, 'files', { value: [
      new window.File(['photo'], 'one.png', { type: 'image/png' }),
      new window.File(['skip'], 'skip.jpg', { type: 'text/plain' }),
      new window.File(['photo'], 'two.webp'),
    ] })
    element.dispatchEvent(new window.Event('change'))
    element.dispatchEvent(new window.Event('change'))
  }
  const canceled = choose()
  canceled.dispatchEvent(new window.Event('cancel'))
  assert.equal(canceled.isConnected, false)
  pick(canceled)
  const retired = choose()
  editor.setReadOnly(true)
  assert.equal(retired.isConnected, false)
  editor.setReadOnly(false)
  pick(retired)
  assert.deepEqual(calls, [])
  pick(choose())
  await settle()
  assert.deepEqual(calls, ['one.png', 'two.webp'])
  assert.deepEqual(saved().images.map(image => image.caption), ['Photo 0', 'one.png', 'two.webp'])
  assert.equal(new Set(saved().images.map(image => image.id)).size, 3)
  assert.equal(editor.undo(), true)
  assert.deepEqual(saved().images.map(image => image.id), ['img0'])
  assert.equal(editor.redo(), true)
  assert.equal(saved().images.length, 3)
})

test('the URL form keeps invalid input editable, respects IME and commits once after reopening', async t => {
  const { window, click, saved, editor } = gallery(t, 2)
  const { document } = window
  const open = async () => {
    click('Add')
    click('URL')
    await settle()
    const input = document.activeElement
    assert.ok(input.matches('.oe-source-editor__field'))
    return input
  }
  const submit = input => input.form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }))
  const first = await open()
  first.value = '   '
  submit(first)
  assert.equal(first.getAttribute('aria-invalid'), 'true')
  first.value = '/dawn.jpg'
  first.dispatchEvent(new window.Event('input', { bubbles: true }))
  assert.equal(first.hasAttribute('aria-invalid'), false)
  const key = (key, isComposing) => first.dispatchEvent(new window.KeyboardEvent('keydown', {
    bubbles: true, cancelable: true, isComposing, key,
  }))
  assert.equal(key('Enter', true), false)
  key('Escape', true)
  assert.equal(document.activeElement, first)
  key('Escape', false)
  assert.notEqual(document.activeElement, first)
  submit(first)
  assert.equal(saved().images.length, 2)
  const current = await open()
  assert.equal(current.value, '')
  current.value = '/morning.jpg'
  submit(current)
  assert.deepEqual(saved().images.map(item => item.url), ['/0.jpg', '/1.jpg', '/morning.jpg'])
  assert.equal(editor.undo(), true)
  assert.equal(saved().images.length, 2)
  assert.equal(editor.canUndo, false)
})

test('overflow moves exchange the intended photos, retire stale drags and preserve keyboard ownership', t => {
  const { window, root, saved, editor } = gallery(t, 7)
  const slot = index => root.querySelector('.oe-gallery__slot[data-image-id=img' + index + ']')
  const drag = (target, type, types = []) => {
    const event = new window.Event(type, { bubbles: true, cancelable: true })
    Object.defineProperty(event, 'dataTransfer', { value: { types, files: [], setData() {} } })
    target.dispatchEvent(event)
    return event
  }
  const initial = saved()
  const other = slot(6)
  assert.ok(other.closest('.oe-gallery__overflow'))
  drag(slot(0), 'dragstart')
  assert.equal(drag(other, 'dragover').defaultPrevented, true)
  assert.equal(drag(root, 'dragover', ['Files']).dataTransfer.dropEffect, 'copy')
  drag(other, 'drop')
  assert.deepEqual(saved(), initial)
  drag(slot(0), 'dragstart')
  drag(other, 'dragover')
  drag(other, 'drop')
  assert.equal(window.document.activeElement, root)
  const images = saved().images
  assert.deepEqual(images.map(i => i.id), ['img6', 'img1', 'img2', 'img3', 'img4', 'img5', 'img0'])
  assert.deepEqual(images[0], initial.images[6])
  assert.deepEqual(images[6], initial.images[0])
  assert.equal(editor.undo(), true)
  assert.deepEqual(saved(), initial)
  drag(other, 'dragstart')
  drag(slot(1), 'drop')
  assert.deepEqual(saved(), initial)
  const move = slot(6).querySelector('.oe-gallery__slot-move--backward')
  move.focus()
  move.click()
  assert.deepEqual(saved().images.slice(-2), [initial.images[6], initial.images[5]])
  assert.equal(window.document.activeElement, root)
  assert.equal(editor.undo(), true)
  assert.deepEqual(saved(), initial)
})

test('Delete all retires a pending library without losing the completed batch on undo', async t => {
  const requests = []
  const { root, click, editor, saved } = gallery(t, 6, {
    actions: [{
      label: 'Library',
      handler: ({ signal }) => new Promise(resolve => requests.push({ signal, resolve })),
    }],
  })
  const before = saved()
  for (let i = 0; i < 2; i++) {
    click('Add')
    click('Library')
  }
  requests[1].resolve([{ url: '/ready.jpg', alt: 'Seventh photo' }])
  await settle()
  const withBatch = saved()
  assert.equal(withBatch.images.length, 7)
  assert.equal(root.querySelector('.oe-gallery__overflow img').alt, 'Seventh photo')
  assert.equal(root.classList.contains('oe-gallery--loading'), true)

  root.querySelector('[aria-label="Delete all"]').click()
  assert.equal(requests[0].signal.aborted, true)
  assert.equal(root.classList.contains('oe-gallery--loading'), false)
  assert.equal(editor.undo(), true)
  requests[0].resolve([{ url: '/late.jpg' }])
  await settle()
  assert.deepEqual(saved(), withBatch)
  assert.equal(editor.undo(), true)
  assert.deepEqual(saved(), before)
  assert.equal(editor.canUndo, false)
})

test('Delete all also revokes the outstanding image picker', async t => {
  const uploads = []
  const { window, root, editor, click, saved } = gallery(t, 2, {
    async uploadFile(file) { uploads.push(file.name); return { url: '/late.png' } },
  })
  const before = saved()
  click('Add')
  click('Upload')
  const picker = window.document.querySelector('input[type=file]')
  assert.ok(picker.isConnected)
  root.querySelector('[aria-label="Delete all"]').click()
  Object.defineProperty(picker, 'files', { value: [new window.File(['x'], 'late.png', { type: 'image/png' })] })
  picker.dispatchEvent(new window.Event('change'))
  await settle()
  assert.deepEqual(uploads, [])
  assert.equal(picker.isConnected, false)
  assert.deepEqual(saved().images, [])
  assert.ok(editor.undo())
  assert.deepEqual(saved(), before)
})
