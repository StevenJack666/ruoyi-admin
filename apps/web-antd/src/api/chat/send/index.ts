import type { SendDTO } from './model';

import { requestClient } from '#/api/request';

/** 发送聊天消息 */
export function chatSend(data: SendDTO) {
  return requestClient.post('/chat/send', data);
}

/**
 * 上传聊天附件
 * @param fileList 文件列表
 * @returns 上传结果
 */
export function uploadFile(fileList: File[]) {
  const formData = new FormData();
  fileList.forEach((file) => {
    formData.append('fileList', file);
  });
  return requestClient.post('/chat/upload', formData, {
    timeout: 60_000,
  });
}
