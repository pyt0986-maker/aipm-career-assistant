import type { LearningPlan, PlanVersions } from "./plan";
import type { AssessmentState, IntakeState } from "./storage";

/**
 * 云端表结构（供 SDK 的 database 模块做类型推导）。
 * 与 mcp 工具执行的 DDL 保持一致；owner_id 由服务端 DEFAULT auth.uid() 填充，
 * 所以 Insert 里刻意不声明它，避免客户端误以为可以传别人的身份。
 */
export interface UserProgressRow {
  id: number;
  owner_id: string;
  owner_name: string | null;
  intake: IntakeState;
  assessment: AssessmentState;
  plan: LearningPlan | PlanVersions | null;
  created_at: string;
  updated_at: string;
}

export interface UserProgressInsert {
  id?: never;
  owner_id?: never;
  owner_name?: string | null;
  intake: IntakeState;
  assessment: AssessmentState;
  plan: LearningPlan | PlanVersions | null;
  updated_at?: string;
}

export interface UserProgressUpdate {
  id?: never;
  owner_id?: never;
  owner_name?: string | null;
  intake?: IntakeState;
  assessment?: AssessmentState;
  plan?: LearningPlan | PlanVersions | null;
  updated_at?: string;
}

export interface Database {
  public: {
    Tables: {
      user_progress: {
        Row: UserProgressRow;
        Insert: UserProgressInsert;
        Update: UserProgressUpdate;
        Relationships: [];
      };
    };
    Views: Record<string, never>;
    Functions: Record<string, never>;
    Enums: Record<string, never>;
    CompositeTypes: Record<string, never>;
  };
}
