import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import { createGalleryPlugin } from '@shelamkoff/rector-plugin-gallery'

test('pasted photos receive distinct identities and abandoned uploads allocate no slot', { timeout: 5000 }, async t => {
  const { window } = new JSDOM()
  t.after(() => window.close())
  const file = new window.File(['photo'], 'dawn.png', { type: 'image/png' })
  const uploadFile = async () => ({ url: '/dawn.png', alt: 'A & B' })
  const { paste } = createGalleryPlugin({ uploadFile }).capabilities
  const controller = new window.AbortController()
  let ids = 0
  const context = { signal: controller.signal, ownerDocument: window.document, createId: () => 'p' + ++ids }
  const input = { kind: 'file', file }
  assert.ok(paste.accepts(input))
  const first = await paste.resolve(input, context)
  const second = await paste.resolve(input, context)
  assert.deepEqual(first.data.images, [{ id: 'p1', url: '/dawn.png', caption: 'A &amp; B' }])
  assert.equal(second.data.images[0].id, 'p2')
  const pending = paste.resolve(input, context)
  controller.abort()
  assert.equal(await pending, null)
  assert.equal(ids, 2)
})

test('selection and cut across captions export only text and keep the original image identities', () => {
  const { schema, capabilities } = createGalleryPlugin()
  const images = ['North', 'South', 'West'].map((caption, i) => ({ id: 'p' + i, url: '/' + i + '.jpg', caption }))
  const { data } = schema.encode({ layout: 'triptych', images })
  const start = { fieldKey: 'image:p0:caption', offset: 2 }
  const end = { fieldKey: 'image:p1:caption', offset: 3 }
  const fields = new Map([
    [start.fieldKey, { before: 'No', selected: 'rth', after: '', length: 5 }],
    [end.fieldKey, { before: '', selected: 'Sou', after: 'th', length: 5 }],
  ])
  const context = { sliceField: key => fields.get(key) ?? null }
  const { selectionSlice, clipboard } = capabilities
  const slice = selectionSlice.slice(data, start, end, context)
  assert.deepEqual(slice.selected, { kind: 'rich-text', data: { text: 'rth<br>Sou' } })
  assert.deepEqual(slice.before.images.map(item => item.caption), ['No', '', ''])
  assert.deepEqual(slice.after.images.map(item => item.caption), ['', 'th', 'West'])
  assert.equal(selectionSlice.slice(data, end, start, context), null)
  const cut = clipboard.slice(data, { field: context.sliceField })
  assert.deepEqual(cut.parts, [{ kind: 'rich-text', html: 'rth<br>Sou' }])
  assert.deepEqual(cut.remaining.images, [
    { ...images[0], caption: 'No' }, { ...images[1], caption: 'th' }, images[2],
  ])
  assert.equal(cut.remaining.layout, 'triptych')
  assert.deepEqual(data.images, images)
})
