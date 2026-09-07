import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { DbClient } from "./types.js";

/**
 * Maps raw Supabase errors into domain-specific or readable errors.
 */
function handleError(error: any): never {
  if (error?.code) {
    throw new Error(`Database Error [${error.code}]: ${error.message} \nDetails: ${error.details || "N/A"}`);
  }
  throw error;
}

export class SupabaseDbClient implements DbClient {
  private client: SupabaseClient;

  /**
   * Initializes the Supabase client.
   * Row Level Security (RLS) is expected to handle isolation.
   * If a JWT token is required, it should be passed in anonKey or configured via headers.
   */
  constructor(url: string, anonKey: string, _userId?: string) {
    this.client = createClient(url, anonKey);
  }

  async listBoards(): Promise<any[]> {
    const { data, error } = await this.client
      .from("boards")
      .select("*")
      .order("position");
    if (error) handleError(error);
    return data || [];
  }

  async createBoard(input: Parameters<DbClient["createBoard"]>[0]): Promise<any> {
    const payload = {
      name: input.name,
      color: input.color || "#4f46e5",
      position: input.position ?? 0,
    };
    const { data, error } = await this.client
      .from("boards")
      .insert(payload)
      .select()
      .single();
    if (error) handleError(error);
    return data;
  }

  async listColumns(boardId?: string): Promise<any[]> {
    let query = this.client.from("columns").select("*").order("position");
    if (boardId) {
      query = query.eq("board_id", boardId);
    }
    const { data, error } = await query;
    if (error) handleError(error);
    return data || [];
  }

  async createColumn(input: Parameters<DbClient["createColumn"]>[0]): Promise<any> {
    const payload = {
      board_id: input.boardId,
      name: input.name,
      position: input.position ?? 0,
    };
    const { data, error } = await this.client
      .from("columns")
      .insert(payload)
      .select()
      .single();
    if (error) handleError(error);
    return data;
  }

  async listTasks(columnId?: string): Promise<any[]> {
    let query = this.client.from("tasks").select("*").is("deleted_at", null).order("position");
    if (columnId) {
      query = query.eq("column_id", columnId);
    }
    const { data, error } = await query;
    if (error) handleError(error);
    return data || [];
  }

  async createTask(input: Parameters<DbClient["createTask"]>[0]): Promise<any> {
    const payload = {
      board_id: input.boardId,
      column_id: input.columnId,
      title: input.title,
      description: input.description || "",
      priority: input.priority || "medium",
      due_date: input.dueDate || null,
      has_due_time: input.hasDueTime ? 1 : 0,
      due_end: input.dueEnd || null,
      recurrence: input.recurrence || "none",
      position: input.position ?? 0,
    };

    const { data, error } = await this.client
      .from("tasks")
      .insert(payload)
      .select()
      .single();
    if (error) handleError(error);
    return data;
  }

  async updateTask(id: string, patch: any): Promise<void> {
    const row: Record<string, any> = {};
    if (patch.boardId !== undefined) row.board_id = patch.boardId;
    if (patch.columnId !== undefined) row.column_id = patch.columnId;
    if (patch.title !== undefined) row.title = patch.title;
    if (patch.description !== undefined) row.description = patch.description;
    if (patch.priority !== undefined) row.priority = patch.priority;
    if (patch.dueDate !== undefined) row.due_date = patch.dueDate;
    if (patch.hasDueTime !== undefined) row.has_due_time = patch.hasDueTime ? 1 : 0;
    if (patch.dueEnd !== undefined) row.due_end = patch.dueEnd;
    if (patch.recurrence !== undefined) row.recurrence = patch.recurrence;
    if (patch.position !== undefined) row.position = patch.position;
    if (patch.completedAt !== undefined) row.completed_at = patch.completedAt;
    if (patch.archivedAt !== undefined) row.archived_at = patch.archivedAt;
    if (patch.deletedAt !== undefined) row.deleted_at = patch.deletedAt;

    const { error } = await this.client
      .from("tasks")
      .update(row)
      .eq("id", id);
    if (error) handleError(error);
  }

  async deleteTask(id: string, hard = false): Promise<void> {
    if (hard) {
      const { error } = await this.client.from("tasks").delete().eq("id", id);
      if (error) handleError(error);
    } else {
      await this.updateTask(id, { deletedAt: new Date().toISOString() });
    }
  }

  async listLabels(): Promise<any[]> {
    const { data, error } = await this.client.from("labels").select("*");
    if (error) handleError(error);
    return data || [];
  }

  async listSubtasks(taskId?: string): Promise<any[]> {
    let query = this.client.from("subtasks").select("*").order("position");
    if (taskId) {
      query = query.eq("task_id", taskId);
    }
    const { data, error } = await query;
    if (error) handleError(error);
    return (data || []).map((row: any) => ({
      id: row.id,
      taskId: row.task_id,
      title: row.title,
      done: !!row.completed || !!row.done, // Handle both 'completed' and 'done' column variations
      position: row.position,
    }));
  }

  async createSubtask(input: Parameters<DbClient["createSubtask"]>[0]): Promise<any> {
    const payload = {
      task_id: input.taskId,
      title: input.title,
      done: input.done ? 1 : 0,
      position: input.position ?? 0,
    };
    const { data, error } = await this.client
      .from("subtasks")
      .insert(payload)
      .select()
      .single();
    if (error) handleError(error);
    return {
      id: data.id,
      taskId: data.task_id,
      title: data.title,
      done: !!data.completed || !!data.done,
      position: data.position,
    };
  }

  async updateSubtask(id: string, patch: Parameters<DbClient["updateSubtask"]>[1]): Promise<void> {
    const row: Record<string, any> = {};
    if (patch.title !== undefined) row.title = patch.title;
    if (patch.done !== undefined) {
      row.done = patch.done ? 1 : 0;
      row.completed = patch.done ? 1 : 0;
    }
    if (patch.position !== undefined) row.position = patch.position;

    const { error } = await this.client
      .from("subtasks")
      .update(row)
      .eq("id", id);
    if (error) handleError(error);
  }

  async deleteSubtask(id: string): Promise<void> {
    const { error } = await this.client.from("subtasks").delete().eq("id", id);
    if (error) handleError(error);
  }

  async createLabel(input: Parameters<DbClient["createLabel"]>[0]): Promise<any> {
    const payload = {
      name: input.name,
      color: input.color,
    };
    const { data, error } = await this.client
      .from("labels")
      .insert(payload)
      .select()
      .single();
    if (error) handleError(error);
    return data;
  }

  async deleteLabel(id: string): Promise<void> {
    const { error } = await this.client.from("labels").delete().eq("id", id);
    if (error) handleError(error);
  }

  async setTaskLabels(taskId: string, labelIds: string[]): Promise<void> {
    const { error } = await this.client.rpc("sync_task_labels", {
      p_task_id: taskId,
      p_label_ids: labelIds,
    });
    if (error) handleError(error);
  }

  async listTemplates(): Promise<any[]> {
    const { data, error } = await this.client
      .from("templates")
      .select("*")
      .order("created_at");
    if (error) handleError(error);
    return data || [];
  }

  async createTemplate(input: Parameters<DbClient["createTemplate"]>[0]): Promise<any> {
    const payload = {
      name: input.name,
      kind: input.kind,
      payload: input.payload,
    };
    const { data, error } = await this.client
      .from("templates")
      .insert(payload)
      .select()
      .single();
    if (error) handleError(error);
    return data;
  }

  async deleteTemplate(id: string): Promise<void> {
    const { error } = await this.client.from("templates").delete().eq("id", id);
    if (error) handleError(error);
  }
}
