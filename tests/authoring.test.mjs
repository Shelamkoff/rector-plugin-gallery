import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import { createEditor } from '@shelamkoff/rector-core'
import { createGalleryPlugin } from '@shelamkoff/rector-plugin-gallery'

test('removing an image preserves the correct caption when two slots use the same URL', t => {
  const { window } = new JSDOM('<main></main>', { url: 'https://example.test/', pretendToBeVisual: true })
  const holder = window.document.querySelector('main')
  const plugin = createGalleryPlugin({ injectStyles: false })
  const block = { id: 'one', type: plugin.type, dataVersion: plugin.schema.currentVersion, data: {
    images: [
      { id: 'x', url: '/shared.png', caption: 'First' },
      { id: 'y', url: '/shared.png', caption: 'Second' },
    ],
  } }
  const editor = createEditor({
    holder, plugins: [plugin], injectStyles: false,
    locale: { 'plugin.gallery.title': 'Gallery' },
    data: { version: '2.0.0', blocks: [block] },
  })
  t.after(() => { editor.destroy(); window.close() })
  const data = () => editor.save().blocks[0].data
  const remove = holder.querySelectorAll('.oe-gallery__slot-remove')[1]
  remove.click()
  assert.deepEqual(data().images.map(image => [image.id, image.caption]), [['x', 'First']])
  assert.equal(editor.undo(), true)
  assert.deepEqual(data().images.map(image => image.caption), ['First', 'Second'])
  editor.setReadOnly(true)
  remove.click()
  assert.equal(data().images.length, 2)
  assert.ok(holder.textContent.includes('First') || holder.querySelector('img[alt=First]'))
})

test('changing layout via the drawer keeps image order and stale controls retire on read-only', { timeout: 5000 }, async t => {
  const { window } = new JSDOM('<main></main>', { url: 'https://example.test/', pretendToBeVisual: true })
  const { document } = window
  const holder = document.querySelector('main')
  const plugin = createGalleryPlugin({ injectStyles: false })
  const images = ['a', 'b', 'c'].map(id => ({ id, url: '/' + id + '.png', caption: id }))
  const block = { id: 'one', type: plugin.type, ...plugin.schema.encode({ images, layout: 'auto' }) }
  const editor = createEditor({
    holder, plugins: [plugin], injectStyles: false,
    locale: { 'plugin.gallery.title': 'Gallery' },
    data: { version: '2.0.0', blocks: [block] },
  })
  t.after(() => { editor.destroy(); window.close() })
  const data = () => editor.save().blocks[0].data
  const before = data()
  const opened = new Promise(resolve => {
    const observer = new window.MutationObserver(() => {
      const layout = document.querySelector('button[data-layout=masonry]')
      if (layout) { observer.disconnect(); resolve(layout) }
    })
    observer.observe(document.body, { childList: true, subtree: true })
  })
  holder.querySelector('.oe-gallery__settings-trigger').click()
  const masonry = await opened
  masonry.click()
  assert.equal(data().layout, 'masonry')
  assert.deepEqual(data().images, before.images)
  const auto = document.querySelector('button[data-layout=auto]')
  editor.setReadOnly(true)
  assert.equal(document.querySelector('[role=dialog]'), null)
  auto.click()
  assert.equal(data().layout, 'masonry')
  editor.setReadOnly(false)
  assert.equal(editor.undo(), true)
  assert.deepEqual(data(), before)
})
