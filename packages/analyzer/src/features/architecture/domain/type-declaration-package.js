/** Map a package specifier to its conventional DefinitelyTyped package name. */
export function typeDeclarationPackageName(packageName) {
  return packageName.startsWith("@")
    ? `@types/${packageName.slice(1).replace("/", "__")}`
    : `@types/${packageName}`;
}
