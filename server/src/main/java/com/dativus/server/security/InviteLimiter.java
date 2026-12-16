package com.dativus.server.security;

import org.springframework.stereotype.Component;

import java.time.Clock;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;

/**
 * 초대 코드 찍어 맞히기 막기: 한 사람이 10분에 5번까지만 틀릴 수 있다.
 * 맞는지 보기 전에 먼저 한 번을 세어, 동시에 여러 번 보내도 5번을 넘지 못한다.
 * 서버를 다시 켜면 횟수가 지워진다. 계정을 여러 개 만드는 경우는 긴 코드(InviteCodes)가 막는다.
 */
@Component
public class InviteLimiter {

    static final int MAX_WRONG = 5;
    static final long WINDOW_MS = 10 * 60_000L;

    private record Tries(long start, int count) {}

    private final Map<UUID, Tries> tries = new ConcurrentHashMap<>();
    private final Clock clock;

    public InviteLimiter() { this(Clock.systemUTC()); }

    InviteLimiter(Clock clock) { this.clock = clock; }

    /** 한 번 세고, 이미 5번 틀렸으면 거절한다 */
    public void take(UUID userId) {
        long now = clock.millis();
        if (tries.size() > 10_000) tries.values().removeIf(t -> now - t.start() >= WINDOW_MS);
        Tries t = tries.compute(userId, (k, old) ->
                old == null || now - old.start() >= WINDOW_MS ? new Tries(now, 1)
                        : new Tries(old.start(), Math.min(old.count() + 1, MAX_WRONG + 1)));
        if (t.count() > MAX_WRONG) {
            long minutes = Math.max(1, (t.start() + WINDOW_MS - now + 59_999) / 60_000);
            throw new TooManyTriesException("초대 코드를 여러 번 틀렸습니다. " + minutes + "분 뒤에 다시 해 주세요.");
        }
    }

    /** 맞는 코드였으면 방금 센 한 번만 돌려준다 (전부 지우면 맞는 코드를 섞어 제한을 피할 수 있다) */
    public void giveBack(UUID userId) {
        tries.computeIfPresent(userId, (k, t) -> t.count() <= 1 ? null : new Tries(t.start(), t.count() - 1));
    }
}
