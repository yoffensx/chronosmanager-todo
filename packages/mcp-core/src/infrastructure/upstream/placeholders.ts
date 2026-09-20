import path from "node:path";

export interface PlaceholderPaths {
  platformRoot: string;
  chronosPath: string;
  dataRoot: string;
}

/**
 * Резолв плейсхолдеров в строках upstream-конфига (args/env/cwd/url).
 *
 * Поддерживается:
 *  - именованные пути: ${AEGIS_ROOT}, ${PLATFORM_ROOT}, ${CHRONOS_PATH},
 *    ${CHRONOS_ROOT}, ${DATA_ROOT};
 *  - произвольные env-переменные: ${NAME};
 *  - дефолты: ${NAME:-fallback} — используется, если переменная не задана
 *    или пуста (семантика bash `${:-}`).
 */
export function resolveUpstreamPlaceholders(
  text: string,
  paths: PlaceholderPaths,
  env: NodeJS.ProcessEnv = process.env
): string {
  const chronosRoot = path.posix.dirname(paths.chronosPath);

  return text
    .replaceAll("${AEGIS_ROOT}", paths.platformRoot)
    .replaceAll("${PLATFORM_ROOT}", paths.platformRoot)
    .replaceAll("${CHRONOS_PATH}", paths.chronosPath)
    .replaceAll("${CHRONOS_ROOT}", chronosRoot)
    .replaceAll("${DATA_ROOT}", paths.dataRoot)
    .replace(/\$\{([A-Za-z0-9_]+)(?::-([^}]*))?\}/g, (_, varName: string, fallback?: string) => {
      const value = env[varName];
      if (value !== undefined && value !== "") return value;
      return fallback ?? "";
    });
}
