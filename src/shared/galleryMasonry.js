import { Masonry } from '@shelamkoff/masonry'
import { mountGalleryMasonry as mount } from '@shelamkoff/rector-model/shared/galleryMasonry.js'

export const mountGalleryMasonry = mount.bind(null, Masonry)
