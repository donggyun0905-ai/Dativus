package com.dativus.server.security;

/** 짧은 시간에 너무 많이 시도했을 때 (429) */
public class TooManyTriesException extends RuntimeException {
    public TooManyTriesException(String message) {
        super(message);
    }
}
