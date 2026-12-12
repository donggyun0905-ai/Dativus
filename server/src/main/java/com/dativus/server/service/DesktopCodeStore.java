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
 * 앱이 한 번 바꾸면 사라지고, 2분이 지나도 사라진다. 서버 메모리에만 있다 (서버가 하나일 때 기준).
 */
@Component
public class DesktopCodeStore {

    static final Duration TTL = Duration.ofMinutes(2);
    private static final SecureRandom RANDOM = new SecureRandom();

    private record Entry(UUID userId, Instant expiresAt) {}

    private final Map<String, Entry> codes = new ConcurrentHashMap<>();
    private final Clock clock;

    public DesktopCodeStore() { this(Clock.systemUTC()); }

    DesktopCodeStore(Clock clock) { this.clock = clock; }

    public String issue(UUID userId) {
        purge();
        byte[] b = new byte[32];
        RANDOM.nextBytes(b);
        String code = Base64.getUrlEncoder().withoutPadding().encodeToString(b);
        codes.put(code, new Entry(userId, clock.instant().plus(TTL)));
        return code;
    }

    /** 맞는 코드면 사용자 id. 한 번 쓰면 지운다. */
    public Optional<UUID> consume(String code) {
        if (code == null || code.isBlank()) return Optional.empty();
        Entry e = codes.remove(code);
        if (e == null || clock.instant().isAfter(e.expiresAt())) return Optional.empty();
        return Optional.of(e.userId());
    }

    private void purge() {
        Instant now = clock.instant();
        codes.values().removeIf(e -> now.isAfter(e.expiresAt()));
    }
}
