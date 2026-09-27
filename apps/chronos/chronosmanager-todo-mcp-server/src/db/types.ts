export interface DbClient {
  listBoards(): Promise<any[]>;
  createBoard(input: {
    name: string;
    color?: string;
    position?: number;
  }): Promise<any>;
  listColumns(boardId?: string): Promise<any[]>;
  createColumn(input: {
    boardId: string;
    name: string;
    position?: number;
  }): Promise<any>;
  listTasks(columnId?: string): Promise<any[]>;
  createTask(input: {
    boardId: string;
    columnId: string;
    title: string;
    description?: string;
    priority?: "low" | "medium" | "high";
    dueDate?: string | null;
    hasDueTime?: boolean;
    dueEnd?: string | null;
    recurrence?: string;
    position?: number;
  }): Promise<any>;
  updateTask(id: string, patch: any): Promise<void>;
  deleteTask(id: string, hard?: boolean): Promise<void>;
  listLabels(): Promise<any[]>;

  // Subtasks
  listSubtasks(taskId?: string): Promise<any[]>;
  createSubtask(input: {
    taskId: string;
    title: string;
    done?: boolean;
    position?: number;
    dueDate?: string | null;
  }): Promise<any>;
  updateSubtask(id: string, patch: {
    title?: string;
    done?: boolean;
    position?: number;
    dueDate?: string | null;
  }): Promise<void>;
  deleteSubtask(id: string): Promise<void>;

  // Labels
  createLabel(input: {
    name: string;
    color: string;
  }): Promise<any>;
  deleteLabel(id: string): Promise<void>;
  setTaskLabels(taskId: string, labelIds: string[]): Promise<void>;

  // Templates
  listTemplates(): Promise<any[]>;
  createTemplate(input: {
    name: string;
    kind: "task" | "board";
    payload: any;
  }): Promise<any>;
  deleteTemplate(id: string): Promise<void>;
}
