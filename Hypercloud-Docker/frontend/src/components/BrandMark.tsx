/** The original, full-resolution Hypercloud artwork used across web and APK. */
export function BrandMark({ className = '' }: { className?: string }) {
  return (
    <img
      className={`bg-black object-contain ${className}`}
      src="/hypercloud-brand-v4.jpg"
      width={1584}
      height={1408}
      alt="Hypercloud"
      loading="eager"
      decoding="async"
      draggable={false}
    />
  );
}
