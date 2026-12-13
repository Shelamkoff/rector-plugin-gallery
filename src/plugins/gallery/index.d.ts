import type {} from './locale/keys.js'
/**
 * Create an immutable Gallery block definition with stable image identities and optional upload/source actions.
 * @param {{uploadFile?:UploadFn,actions?:SourceAction[],injectStyles?:boolean,css?:string}} [config]
 * @returns {import('@shelamkoff/rector-model/plugin-kit/types').BlockPluginDefinition<any>}
 */
export function createGalleryPlugin(config?: {
    uploadFile?: UploadFn;
    actions?: SourceAction[];
    injectStyles?: boolean;
    css?: string;
}): import("@shelamkoff/rector-model/plugin-kit/types.js").BlockPluginDefinition<any>;
export type UploadFn = (file: File, context: {
    signal: AbortSignal;
}) => Promise<{
    url: string;
    alt?: string;
}>;
export type SourceAction = {
    label: string;
    icon?: string;
    handler: (context: {
        signal: AbortSignal;
    }) => Promise<Array<{
        url: string;
        alt?: string;
    }> | null>;
};
