import type { ConfigurationMount, ConfigurationSource } from "#src/features/configuration/domain/configuration-source.types.js";

export function configurationSourceAt(keys: readonly (string | number)[], mounts: readonly ConfigurationMount[] = []): ConfigurationSource {
  let nearest: ConfigurationMount | undefined;
  for (const mount of mounts) {
    if ((!nearest || mount.keys.length > nearest.keys.length) && mount.keys.every((key, index) => String(key) === String(keys[index]))) {
      nearest = mount;
    }
  }
  return { file: nearest?.file ?? null, keys: keys.slice(nearest?.keys.length ?? 0) };
}
