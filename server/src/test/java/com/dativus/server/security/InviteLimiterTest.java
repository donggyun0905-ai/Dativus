package com.dativus.server.security;

import org.junit.jupiter.api.*;

import java.time.*;
import java.util.UUID;

import static org.assertj.core.api.Assertions.*;

@DisplayName("InviteLimiter — 초대 코드 찍어 맞히기 막기")
class InviteLimiterTest {

    private long now = 1_000_000;
    private final InviteLimiter limiter = new InviteLimiter(new Clock() {
        public ZoneId getZone() { return ZoneOffset.UTC; }
        public Clock withZone(ZoneId z) { return this; }
        public Instant instant() { return Instant.ofEpochMilli(now); }
    });
    private final UUID me = UUID.randomUUID();

    private void wrong(int n) { for (int i = 0; i < n; i++) limiter.take(me); }

    @Test @DisplayName("5번까지 되고 6번째부터 막힌다. 다른 사람은 그대로")
    void blocks() {
        wrong(5);
        assertThatThrownBy(() -> limiter.take(me)).isInstanceOf(TooManyTriesException.class).hasMessageContaining("10분");
        assertThatCode(() -> limiter.take(UUID.randomUUID())).doesNotThrowAnyException();
    }

    @Test @DisplayName("10분이 지나면 풀린다. 막힌 동안 더 눌러도 길어지지 않는다")
    void opensAgain() {
        wrong(5);
        now += InviteLimiter.WINDOW_MS - 1;
        assertThatThrownBy(() -> limiter.take(me)).hasMessageContaining("1분");
        now += 1;
        assertThatCode(() -> limiter.take(me)).doesNotThrowAnyException();
    }

    @Test @DisplayName("맞는 코드를 섞어도 틀린 횟수는 지워지지 않는다")
    void mixingDoesNotReset() {
        wrong(4);
        limiter.take(me);
        limiter.giveBack(me);
        wrong(1);
        assertThatThrownBy(() -> limiter.take(me)).isInstanceOf(TooManyTriesException.class);
    }

    @Test @DisplayName("코드는 10자리 대문자·숫자, 빈칸과 소문자는 봐준다")
    void codes() {
        assertThat(InviteCodes.create()).matches("[0-9A-F]{10}");
        assertThat(InviteCodes.clean(" ab12cd ")).isEqualTo("AB12CD");
        assertThat(InviteCodes.clean(null)).isEmpty();
    }
}
