package com.dativus.server.service;

import org.springframework.stereotype.Component;

import java.security.SecureRandom;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Base64;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;

/**
 * 웹 → Dati 앱으로 로그인을 넘기는 일회용 코드.
 * 웹에서 'Dati 켜기'를 누르면 발급되고, dativus://login?code=... 링크로 앱에 전달된다.
 * 앱이 한 번 바꾸면 다시 못 쓰고, 2분이 지나면 사라진다. 서버 메모리에만 있다 (서버가 하나일 때 기준).
 * 웹은 status()로 앱이 코드를 받아 갔는지 보고, 안 받아 갔으면 설치 창을 띄운다.
 */
@Component
public class DesktopCodeStore {

    static final Duration TTL = Duration.ofMinutes(2);
    private static final SecureRandom RANDOM = new SecureRandom();

    private record Entry(UUID userId, Instant expiresAt, boolean used) {}

    public enum Status { PENDING, USED, EXPIRED, UNKNOWN }

    private final Map<String, Entry> codes = new ConcurrentHashMap<>();
    private final Clock clock;

    public DesktopCodeStore() { this(Clock.systemUTC()); }

    DesktopCodeStore(Clock clock) { this.clock = clock; }

    public String issue(UUID userId) {
        purge();
        byte[] b = new byte[32];
        RANDOM.nextBytes(b);
        String code = Base64.getUrlEncoder().withoutPadding().encodeToString(b);
        codes.put(code, new Entry(userId, clock.instant().plus(TTL), false));
        return code;
    }

    /** 맞는 코드면 사용자 id. 한 번 쓰면 '사용됨'으로 남아 다시는 못 쓴다. */
    public Optional<UUID> consume(String code) {
        if (code == null || code.isBlank()) return Optional.empty();
        Instant now = clock.instant();
        Entry[] taken = new Entry[1];
        codes.computeIfPresent(code, (k, e) -> {
            if (e.used() || now.isAfter(e.expiresAt())) return e;
            taken[0] = e;
            return new Entry(e.userId(), e.expiresAt(), true);
        });
        return taken[0] == null ? Optional.empty() : Optional.of(taken[0].userId());
    }

    /** 코드를 발급받은 사용자만 상태를 볼 수 있다. 남의 코드는 UNKNOWN. */
    public Status status(String code, UUID userId) {
        if (code == null) return Status.UNKNOWN;
        Entry e = codes.get(code);
        if (e == null || !e.userId().equals(userId)) return Status.UNKNOWN;
        if (e.used()) return Status.USED;
        return clock.instant().isAfter(e.expiresAt()) ? Status.EXPIRED : Status.PENDING;
    }

    private void purge() {
        Instant now = clock.instant();
        codes.values().removeIf(e -> now.isAfter(e.expiresAt()));
    }
}
