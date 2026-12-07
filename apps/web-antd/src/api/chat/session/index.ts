import type { SessionQuery, SessionVO, SessionForm } from './model';
import type { ID, IDS, PageResult } from '#/api/common';
import { requestClient } from '#/api/request';

/** 查询会话列表 */
export function sessionList(params?: SessionQuery) {
    return requestClient.get<PageResult<SessionVO>>('/system/session/list', {
        params,
    });
}

/** 新增会话 */
export function sessionAdd(data: SessionForm) {
    return requestClient.postWithMsg<SessionVO>('/system/session', data);
}

/** 更新会话 */
export function sessionUpdate(data: SessionForm) {
    return requestClient.putWithMsg<void>('/system/session', data);
}
/** 删除会话 */
export function sessionRemove(id: ID | IDS) {
    return requestClient.deleteWithMsg<void>(`/system/session/${id}`);
}

export function getSession(id: ID) {
    return requestClient.get<SessionVO>(`/system/session/${id}`);
}