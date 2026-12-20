export type VibeXProvider = 'NOTION' | 'GITHUB';

const notionDomains = ['notion.com', 'notion.so', 'notion.site'];

function isDomainOrSubdomain(host: string, domain: string) {
  return host === domain || host.endsWith(`.${domain}`);
}

export function isAllowedVibeXTarget(provider: VibeXProvider, value: string) {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password) return false;

    const host = url.hostname.toLowerCase();
    return provider === 'NOTION'
      ? notionDomains.some(domain => isDomainOrSubdomain(host, domain))
      : isDomainOrSubdomain(host, 'github.com');
  } catch {
    return false;
  }
}