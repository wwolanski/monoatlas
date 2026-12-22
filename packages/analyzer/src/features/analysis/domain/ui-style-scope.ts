export const styleSourcePattern = /\.(?:css|scss|sass|less|styl)$/i;
export const testStylePath = /(?:^|\/)(?:tests?|__tests__|fixtures|__fixtures__)(?:\/|$)|\.(?:test|spec)\.[^.]+$/;

export function isProductionStyleAsset(file: string, testRoots: readonly string[]): boolean {
  return (styleSourcePattern.test(file) || file.endsWith(".html")) && !testStylePath.test(file) &&
    !testRoots.some((root) => file === root || file.startsWith(`${root}/`));
}
