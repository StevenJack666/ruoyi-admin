import type { BaseEntity, PageQuery } from '#/api/common';

export interface MessageFileVO {
  /**
   * 文件 id（上传后返回的 ossId）
   */
  ossId?: number | string;
  /**
   * 存储文件名
   */
  fileName?: string;
  /**
   * 原始文件名
   */
  originalName?: string;
  /**
   * 文件后缀
   */
  fileSuffix?: string;
  /**
   * 文件大小（字节）
   */
  fileSize?: number;
  /**
   * 访问地址
   */
  url?: string;
}

export interface MessageVO {
  /**
   * 主键
   */
  id: number | string;

  /**
   * 会话id
   */
  sessionId: number | string;

  /**
   * 用户id
   */
  userId: number | string;

  /**
   * 消息内容
   */
  content: string;

  /**
   * 对话角色
   */
  role: string;

  /**
   * 累计 Tokens
   */
  totalTokens: number;

  /**
   * 模型名称
   */
  modelName: string;

  /**
   * 备注
   */
  remark: string;

  /**
   * 消息附件列表
   */
  fileList?: MessageFileVO[];
}

export interface MessageForm extends BaseEntity {
  /**
   * 主键
   */
  id?: number | string;

  /**
   * 会话id
   */
  sessionId?: number | string;

  /**
   * 用户id
   */
  userId?: number | string;

  /**
   * 消息内容
   */
  content?: string;

  /**
   * 对话角色
   */
  role?: string;

  /**
   * 累计 Tokens
   */
  totalTokens?: number;

  /**
   * 模型名称
   */
  modelName?: string;

  /**
   * 备注
   */
  remark?: string;
}

export interface MessageQuery extends PageQuery {
  /**
   * 会话id
   */
  sessionId?: number | string;

  /**
   * 用户id
   */
  userId?: number | string;

  /**
   * 消息内容
   */
  content?: string;

  /**
   * 对话角色
   */
  role?: string;

  /**
   * 累计 Tokens
   */
  totalTokens?: number;

  /**
   * 模型名称
   */
  modelName?: string;

  /**
   * 日期范围参数
   */
  params?: any;
}
