import type { BaseEntity, PageQuery } from '#/api/common'
import type { MessageVO } from '../message/model';

export interface SessionVO {
  id: number | string;
  title?: string;
  sessionTitle?: string;
  sessionContent?: string;
  userId?: number | string;
  createTime?: string;
  updateTime?: string;
  updatedAt?: string;
  remark?: string;
  /** 会话消息列表（详情接口返回） */
  messages?: MessageVO[];
}

export interface SessionForm extends BaseEntity {
  id?: number | string;
  title?: string;
  sessionTitle?: string;
  sessionContent?: string;
  userId?: number | string;
  remark?: string;
}

export interface SessionQuery extends PageQuery {
  title?: string;
  userId?: number | string;
}