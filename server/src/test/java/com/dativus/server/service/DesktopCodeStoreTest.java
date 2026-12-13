package com.dativus.server.service;

import org.junit.jupiter.api.Test;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;

class DesktopCodeStoreTest {

    static class MovableClock extends Clock {
        Instant now = Instant.parse("2026-12-13T00:00:00Z");
        @Override public ZoneOffset getZone() { return ZoneOffset.UTC; }
        @Override public Clock withZone(java.time.ZoneId zone) { return this; }
        @Override public Instant instant() { return now; }
    }

    @Test
    void codeWorksOnceForTheSameUser() {
        DesktopCodeStore store = new DesktopCodeStore();
        UUID user = UUID.randomUUID();
        String code = store.issue(user);
        assertTrue(code.length() >= 40);
        assertEquals(user, store.consume(code).orElseThrow());
        assertTrue(store.consume(code).isEmpty(), "두 번째는 안 된다");
    }

    @Test
    void codeExpiresAfterTwoMinutes() {
        MovableClock clock = new MovableClock();
        DesktopCodeStore store = new DesktopCodeStore(clock);
        String code = store.issue(UUID.randomUUID());
        clock.now = clock.now.plus(DesktopCodeStore.TTL).plus(Duration.ofSeconds(1));
        assertTrue(store.consume(code).isEmpty());
    }

    @Test
    void unknownOrBlankCodeIsRejected() {
        DesktopCodeStore store = new DesktopCodeStore();
        assertTrue(store.consume("nope").isEmpty());
        assertTrue(store.consume("").isEmpty());
        assertTrue(store.consume(null).isEmpty());
    }

    @Test
    void statusShowsWhetherTheAppTookTheCode() {
        MovableClock clock = new MovableClock();
        DesktopCodeStore store = new DesktopCodeStore(clock);
        UUID user = UUID.randomUUID();
        String code = store.issue(user);
        assertEquals(DesktopCodeStore.Status.PENDING, store.status(code, user));
        assertEquals(DesktopCodeStore.Status.UNKNOWN, store.status(code, UUID.randomUUID()), "남의 코드는 안 보인다");
        store.consume(code);
        assertEquals(DesktopCodeStore.Status.USED, store.status(code, user));

        String other = store.issue(user);
        clock.now = clock.now.plus(DesktopCodeStore.TTL).plus(Duration.ofSeconds(1));
        assertEquals(DesktopCodeStore.Status.EXPIRED, store.status(other, user));
    }
}
