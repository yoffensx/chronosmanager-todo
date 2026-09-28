import { BOARD_COLORS } from "@/shared/lib/types"
import type { Board, Column } from "@/shared/lib/types"
import { uid } from "@/shared/lib/utils"
import { getDefaultColumnNames } from "@/shared/lib/i18n"
import type { PersistFn } from "./persist"
import type { Slice, StoreGet, StoreSet } from "./types"

export function createBoardsSlice(
  set: StoreSet,
  get: StoreGet,
  persist: PersistFn,
): Slice<
  | "createBoard"
  | "renameBoard"
  | "setBoardColor"
  | "deleteBoard"
  | "reorderBoards"
  | "addColumn"
  | "renameColumn"
  | "deleteColumn"
  | "reorderColumns"
  | "updateColumnWipLimit"
> {
  return {
    // boards
    createBoard: async (name) => {
      const id = uid()
      const position = get().boards.length
      const color = BOARD_COLORS[position % BOARD_COLORS.length]
      const board: Board = {
        id,
        name,
        color,
        position,
        createdAt: new Date().toISOString(),
      }
      const cols: Column[] = getDefaultColumnNames().map((n, i) => ({
        id: uid(),
        boardId: id,
        name: n,
        position: i,
      }))
      set((prev) => ({
        boards: [...prev.boards, board],
        columns: [...prev.columns, ...cols],
      }))
      const s = get().storage!
      await s.createBoard(board)
      await s.createColumns(cols)
      return id
    },
    renameBoard: (id, name) => {
      set((prev) => ({
        boards: prev.boards.map((b) => (b.id === id ? { ...b, name } : b)),
      }))
      const s = get().storage!
      persist(() => s.renameBoard(id, name))
    },
    setBoardColor: (id, color) => {
      set((prev) => ({
        boards: prev.boards.map((b) => (b.id === id ? { ...b, color } : b)),
      }))
      const s = get().storage!
      persist(() => s.updateBoardColor(id, color))
    },
    deleteBoard: (id) => {
      set((prev) => {
        const tasks = prev.tasks.filter((t) => t.boardId !== id)
        return {
          boards: prev.boards.filter((b) => b.id !== id),
          columns: prev.columns.filter((c) => c.boardId !== id),
          tasks,
          activeTasks: tasks.filter((t) => !t.archivedAt && !t.deletedAt),
        }
      })
      const s = get().storage!
      persist(() => s.deleteBoard(id))
    },
    reorderBoards: (updated) => {
      const byId = new Map(updated.map((b) => [b.id, b]))
      set((prev) => ({
        boards: prev.boards.map((b) => byId.get(b.id) ?? b),
      }))
      const s = get().storage!
      persist(() => s.reorderBoards(updated))
    },

    // columns
    addColumn: (boardId, name) => {
      const boardCols = get().columns.filter((c) => c.boardId === boardId)
      const col: Column = { id: uid(), boardId, name, position: boardCols.length }
      set((prev) => ({ columns: [...prev.columns, col] }))
      const s = get().storage!
      persist(() => s.createColumn(col))
    },
    renameColumn: (id, name) => {
      set((prev) => ({
        columns: prev.columns.map((c) => (c.id === id ? { ...c, name } : c)),
      }))
      const s = get().storage!
      persist(() => s.renameColumn(id, name))
    },
    deleteColumn: (id) => {
      set((prev) => {
        const tasks = prev.tasks.filter((t) => t.columnId !== id)
        return {
          columns: prev.columns.filter((c) => c.id !== id),
          tasks,
          activeTasks: tasks.filter((t) => !t.archivedAt && !t.deletedAt),
        }
      })
      const s = get().storage!
      persist(() => s.deleteColumn(id))
    },
    reorderColumns: (updated) => {
      const byId = new Map(updated.map((c) => [c.id, c]))
      set((prev) => ({
        columns: prev.columns.map((c) => byId.get(c.id) ?? c),
      }))
      const s = get().storage!
      persist(() => s.reorderColumns(updated))
    },
    updateColumnWipLimit: (id, wipLimit) => {
      set((prev) => ({
        columns: prev.columns.map((c) => (c.id === id ? { ...c, wipLimit } : c)),
      }))
      const s = get().storage!
      persist(() => s.updateColumnWipLimit(id, wipLimit))
    },
  }
}
