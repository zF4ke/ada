/** Image viewers start around their content, while normal resizing remains unrestricted. */
export const artifactImageWindowPolicy = {
  preferredWidth: 560, minimumWidth: 360,
  headerHeight: 65, footerHeight: 57, horizontalInset: 24, verticalInset: 20,
} as const;

export function artifactImageWindowSize(image: { width: number; height: number }, area: { width: number; height: number }) {
  if (![image.width, image.height, area.width, area.height].every(value => Number.isFinite(value) && value > 0)) throw new Error('Image and display dimensions must be positive.');
  const policy = artifactImageWindowPolicy;
  const horizontal = policy.horizontalInset * 2;
  const chrome = policy.headerHeight + policy.footerHeight + policy.verticalInset * 2;
  const maximumWidth = Math.min(policy.preferredWidth, area.width);
  const scale = Math.min(1, Math.max(1, maximumWidth - horizontal) / image.width, Math.max(1, area.height - chrome) / image.height);
  return {
    width: Math.min(area.width, Math.max(policy.minimumWidth, Math.ceil(image.width * scale) + horizontal)),
    height: Math.min(area.height, Math.ceil(image.height * scale) + chrome),
    minWidth: Math.min(policy.minimumWidth, area.width), minHeight: Math.min(chrome + 1, area.height),
  };
}
