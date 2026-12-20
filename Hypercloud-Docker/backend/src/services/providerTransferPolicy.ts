export type UploadMode = 'simple' | 'multipart' | 'direct' | 'direct-multipart';

/**
 * Enables only provider-supported transfer paths. Drime's browser multipart
 * flow uses temporary signed part URLs and falls back to the authenticated
 * server proxy if browser CORS prevents confirming a part.
 */
export const providerTransferPolicy = {
  GDRIVE: {
    browserResumableUpload: true,
    browserMultipartUpload: false,
    providerSideCopy: false,
  },
  DRIME: {
    browserResumableUpload: false,
    browserMultipartUpload: true,
    providerSideCopy: false,
  },
  PCLOUD: {
    browserResumableUpload: false,
    browserMultipartUpload: false,
    providerSideCopy: false,
  },
  MEGA: {
    browserResumableUpload: false,
    browserMultipartUpload: false,
    providerSideCopy: false,
  },
} as const;

export type SupportedProvider = keyof typeof providerTransferPolicy;

function hasProviderPolicy(provider: string): provider is SupportedProvider {
  return Object.prototype.hasOwnProperty.call(providerTransferPolicy, provider);
}

export function supportsBrowserResumableUpload(provider: string): boolean {
  return hasProviderPolicy(provider)
    && providerTransferPolicy[provider].browserResumableUpload;
}

export function supportsBrowserMultipartUpload(provider: string): boolean {
  return hasProviderPolicy(provider)
    && providerTransferPolicy[provider].browserMultipartUpload;
}

export function selectUploadMode(
  provider: string,
  size: number,
  simpleThreshold: number,
): UploadMode {
  if (!Number.isSafeInteger(size) || size < 0) {
    throw new Error('Upload size must be a non-negative safe integer.');
  }
  if (!Number.isSafeInteger(simpleThreshold) || simpleThreshold <= 0) {
    throw new Error('Simple upload threshold must be a positive safe integer.');
  }
  if (!hasProviderPolicy(provider)) {
    throw new Error(`No transfer policy is defined for provider ${provider}.`);
  }
  if (size >= simpleThreshold && supportsBrowserResumableUpload(provider)) {
    return 'direct';
  }
  if (size >= simpleThreshold && supportsBrowserMultipartUpload(provider)) {
    return 'direct-multipart';
  }
  return size < simpleThreshold ? 'simple' : 'multipart';
}