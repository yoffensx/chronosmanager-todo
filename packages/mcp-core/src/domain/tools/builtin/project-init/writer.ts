/**
 * writer.ts
 *
 * Единственный адаптер файловой системы генератора проектов: записывает
 * подготовленный ядром список GeneratedFile на диск.
 *
 * Контракт безопасности:
 * - целевой каталог должен быть несуществующим или ПУСТЫМ: генератор
 *   никогда не перезаписывает существующий проект (защита от затирания);
 * - пути файлов берутся только из результата generateProjectFiles
 *   (константы + имя проекта), произвольные пути из аргументов сюда
 *   не попадают;
 * - метод возвращает список абсолютных записанных путей для отчёта тула.
 */

import fs from "node:fs";
import path from "node:path";
import { GeneratedFile } from "./generator.js";

/**
 * Создаёт целевой каталог со всеми промежуточными и записывает файлы.
 *
 * @param targetDir абсолютный или относительный путь к корню нового проекта.
 * @param files файлы, подготовленные чистым ядром генерации.
 * @returns абсолютные пути записанных файлов в порядке записи.
 * @throws Error если targetDir существует и не пуст, либо запись не удалась.
 */
export function writeProjectFiles(targetDir: string, files: GeneratedFile[]): string[] {
  const root = path.resolve(targetDir);

  if (fs.existsSync(root)) {
    if (!fs.statSync(root).isDirectory()) {
      throw new Error(`targetDir exists and is not a directory: ${root}`);
    }
    const existing = fs.readdirSync(root);
    if (existing.length > 0) {
      throw new Error(
        `targetDir is not empty (${existing.length} entries): generator never overwrites an existing project, got: ${root}`
      );
    }
  }

  const written: string[] = [];
  for (const file of files) {
    const absolute = path.join(root, ...file.path.split("/"));
    fs.mkdirSync(path.dirname(absolute), { recursive: true });
    fs.writeFileSync(absolute, file.content, "utf-8");
    written.push(absolute);
  }
  return written;
}
