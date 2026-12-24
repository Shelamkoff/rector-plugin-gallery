import test from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import { createEditor } from '@shelamkoff/rector-core'
import { createGalleryPlugin } from '@shelamkoff/rector-plugin-gallery'

test('removing a gallery before its first measurement retires pending masonry callbacks', { timeout: 10000 }, async t => {
  const { window } = new JSDOM('<main></main>', { url: 'https://reader.test/', pretendToBeVisual: true })
  const { document } = window
  const holder = document.querySelector('main')
  let notify
  const started = new Promise(resolve => { notify = resolve })
  window.ResizeObserver = class {
    constructor(callback) { this.callback = callback; this.disconnected = 0 }
    observe(element) {
      if (element.classList.contains('eg--masonry')) notify({ grid: element, observer: this })
    }
    unobserve() {}
    disconnect() { this.disconnected++ }
  }
  const gallery = createGalleryPlugin({ injectStyles: false })
  const block = { layout: 'masonry', images: ['a', 'b', 'c'].map(id => ({
    id, caption: id, url: '/' + id + '.jpg',
  })) }
  const editor = createEditor({
    holder, plugins: [gallery], injectStyles: false, locale: { 'plugin.gallery.title': 'Gallery' },
    data: { version: '2.0.0', blocks: [{ id: 'grid', type: gallery.type, ...gallery.schema.encode(block) }] },
  })
  t.after(() => { editor.destroy(); window.close() })
  const { grid, observer } = await started
  assert.ok(grid.isConnected)
  assert.equal(observer.disconnected, 0)
  editor.blocks.remove('grid')
  assert.equal(grid.isConnected, false)
  assert.equal(observer.disconnected, 1)
  document.body.append(grid)
  let measurements = 0
  grid.getBoundingClientRect = () => { measurements++; return new window.DOMRect(0, 0, 900, 600) }
  observer.callback([{ target: grid }])
  await new Promise(resolve => window.requestAnimationFrame(resolve))
  assert.equal(measurements, 0)
  assert.equal(grid.querySelector('.masonry-item'), null)
  assert.equal(editor.save().blocks.some(item => item.id === 'grid'), false)
})
