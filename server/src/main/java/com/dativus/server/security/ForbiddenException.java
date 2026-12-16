package com.dativus.server.security;

/** 로그인은 했지만 볼 권한이 없을 때 (403) */
public class ForbiddenException extends RuntimeException {
    public ForbiddenException() {
        super("볼 수 있는 권한이 없습니다.");
    }
}
