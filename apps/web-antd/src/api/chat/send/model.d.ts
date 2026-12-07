/** 工作流请求体（按后端字段补全） */
export interface WorkFlowRunner {
    workflowId?: string;
    inputs?: {
        name: string;
        type: string;
        content: {
            value: string;
            type: string;
        };
    }[];
}

/** 人机交互继续输入（按后端字段补全） */
export interface ReSumeRunner {
    runtimeUuid?: string;
    feedbackContent?: string;
}

export interface SendDTO {
    /** 传入的模型（必填） */
    model: string;
    /** 对话消息（必填） */
    content: string;
    /** 工作流请求体 */
    workFlowRunner?: WorkFlowRunner;
    /** 人机交互信息体 */
    reSumeRunner?: ReSumeRunner;
    /** 是否为人机交互用户继续输入 */
    isResume?: boolean;
    /** 是否启用工作流 */
    enableWorkFlow?: boolean;
    /** 会话 id */
    sessionId?: string;
    /** 知识库 id */
    knowledgeId?: string;
    /** 应用 ID */
    appId?: string;
    /** 对话 id（每个聊天窗口都不一样） */
    uuid?: number;
    /** 是否启用深度思考 */
    enableThinking?: boolean;
    /** 是否支持联网 */
    enableInternet?: boolean;
    isUploadFile?: boolean;
    ossIds?: any[];
    agentId?: number;
}