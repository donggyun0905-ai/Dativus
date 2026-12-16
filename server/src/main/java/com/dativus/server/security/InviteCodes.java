package com.dativus.server.security;

import java.util.Locale;
import java.util.UUID;

/** 초대 코드. 새 코드는 10자리(약 1조 가지), 예전 6자리 코드도 그대로 쓸 수 있다 */
public final class InviteCodes {

    private InviteCodes() {}

    public static String create() {
        return UUID.randomUUID().toString().replace("-", "").substring(0, 10).toUpperCase(Locale.ROOT);
    }

    /** 앞뒤 빈칸과 소문자는 봐준다 */
    public static String clean(String code) {
        return code == null ? "" : code.trim().toUpperCase(Locale.ROOT);
    }
}
