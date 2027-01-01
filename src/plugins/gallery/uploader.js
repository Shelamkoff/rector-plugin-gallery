import { readImageDataUrl } from '@shelamkoff/rector-model/plugins/shared/readImageDataUrl.js'
import { uploadGalleryFiles } from './remoteUpload.js'

/**
 * @typedef {(file: File, context: { signal: AbortSignal }) => Promise<{ url: string, alt?: string }>} UploadFn
 */

/**
 * Resolve a batch of gallery images through a consumer upload callback or
 * local data URLs. The caller owns loading state and operation lifetime.
 * Result order always follows input-file order; failed files are omitted.
 * Failure to apply a completed batch rejects handle() in both upload modes.
 */
export class GalleryUploader {
  /** @type {UploadFn | undefined} */
  #uploadFn

  /** @param {{ uploadFile?: UploadFn }} config */
  constructor(config) {
    this.#uploadFn = config.uploadFile
  }

  /**
   * @param {File[]} files
   * @param {(images: Array<{ url: string, caption: string }>) => void} onAdded
   * @param {AbortSignal | undefined} signal
   * @param {Document} [ownerDocument]
   * @returns {Promise<void>}
   */
  async handle(files, onAdded, signal, ownerDocument = globalThis.document) {
    if (signal?.aborted || files.length === 0) return
    if (this.#uploadFn) {
      return uploadGalleryFiles(this.#uploadFn, files, onAdded, signal, ownerDocument)
    }

    // One batch owns the parallel reads. If a reader cannot be constructed,
    // release all earlier readers before propagating that setup failure.
    const Controller = ownerDocument?.defaultView?.AbortController ?? AbortController
    const batch = new Controller()
    const cancel = () => batch.abort()
    signal?.addEventListener('abort', cancel, { once: true })
    try {
      if (signal?.aborted) return
      /** @type {Array<{ url: string, caption: string } | null>} */
      const results = files.map(() => null)
      await Promise.all(files.map((file, index) => readImageDataUrl(file, ({ url }) => {
        results[index] = { url, caption: '' }
      }, batch.signal, ownerDocument)))
      const added = results.filter(item => item !== null)
      if (!signal?.aborted && added.length) onAdded(added)
    } finally {
      signal?.removeEventListener('abort', cancel)
      cancel()
    }
  }
}
