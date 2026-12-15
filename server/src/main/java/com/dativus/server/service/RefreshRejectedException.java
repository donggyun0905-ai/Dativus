package com.dativus.server.service;

/** refresh token이 없거나 만료돼서 다시 로그인해야 할 때만 던진다 (DB 장애 같은 서버 쪽 문제와 구분). */
public class RefreshRejectedException extends RuntimeException {
    public RefreshRejectedException(String message) {
        super(message);
    }
}
