package com.dativus.server.controller;

import com.dativus.server.dto.LoginRequest;
import com.dativus.server.dto.LoginResponse;
import com.dativus.server.service.AuthService;
import com.dativus.server.service.RefreshRejectedException;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.util.Map;

@Slf4j
@RestController
@RequestMapping("/api/v1/auth")
@RequiredArgsConstructor
public class AuthController {

    private final AuthService authService;

    @PostMapping("/login")
    public ResponseEntity<?> login(@RequestBody LoginRequest request) {
        try {
            LoginResponse response = authService.login(request);
            return ResponseEntity.ok(response);
        } catch (RuntimeException e) {
            return ResponseEntity.status(401).body(Map.of("error", e.getMessage()));
        }
    }

    @PostMapping("/refresh")
    public ResponseEntity<?> refresh(@RequestBody Map<String, String> request) {
        try {
            String refreshToken = request.get("refresh_token");
            if (refreshToken == null || refreshToken.isBlank()) {
                return ResponseEntity.status(400).body(Map.of("error", "refresh_token이 필요합니다."));
            }
            LoginResponse response = authService.refresh(refreshToken);
            return ResponseEntity.ok(response);
        } catch (RefreshRejectedException e) {
            return ResponseEntity.status(401).body(Map.of("error", e.getMessage()));
        } catch (RuntimeException e) {
            // DB가 잠깐 안 되는 것 등은 토큰 거절이 아니다. 401로 답하면 Dati가 로그인을 지운다 (2026-12-15)
            log.warn("토큰 갱신 실패 (서버 쪽 문제)", e);
            return ResponseEntity.status(503).body(Map.of("error", "서버가 잠깐 바빠요. 조금 뒤에 다시 시도해 주세요."));
        }
    }

    /** 웹(로그인한 상태)에서 'Dati 켜기': Dati 앱에 넘길 일회용 코드 */
    @PostMapping("/desktop-code")
    public ResponseEntity<?> desktopCode(org.springframework.security.core.Authentication auth) {
        if (auth == null || auth.getName() == null) {
            return ResponseEntity.status(401).body(Map.of("error", "로그인이 필요합니다."));
        }
        return ResponseEntity.ok(Map.of("code", authService.issueDesktopCode(auth.getName()), "expires_in", 120));
    }

    /** 웹: Dati 앱이 코드를 받아 갔는지 (pending | used | expired | unknown). 안 받아 갔으면 설치 창을 띄운다 */
    @GetMapping("/desktop-code/status")
    public ResponseEntity<?> desktopCodeStatus(@RequestParam("code") String code,
                                               org.springframework.security.core.Authentication auth) {
        if (auth == null || auth.getName() == null) {
            return ResponseEntity.status(401).body(Map.of("error", "로그인이 필요합니다."));
        }
        return ResponseEntity.ok(Map.of("status", authService.desktopCodeStatus(code, auth.getName())));
    }

    /** 웹: 이 계정에 Dati가 연결돼 있는지 {connected, lastSeenMinutes} */
    @GetMapping("/desktop/status")
    public ResponseEntity<?> desktopStatus(org.springframework.security.core.Authentication auth) {
        if (auth == null || auth.getName() == null) {
            return ResponseEntity.status(401).body(Map.of("error", "로그인이 필요합니다."));
        }
        return ResponseEntity.ok(authService.desktopStatus(auth.getName()));
    }

    /** Dati 앱: 일회용 코드를 토큰으로 바꾼다 (로그인 없이 부르는 곳) */
    @PostMapping("/desktop-exchange")
    public ResponseEntity<?> desktopExchange(@RequestBody Map<String, String> request) {
        try {
            return ResponseEntity.ok(authService.exchangeDesktopCode(request.get("code")));
        } catch (RuntimeException e) {
            return ResponseEntity.status(401).body(Map.of("error", e.getMessage()));
        }
    }

    @PostMapping("/logout")
    public ResponseEntity<?> logout(@RequestBody Map<String, String> request) {
        String refreshToken = request.get("refresh_token");
        if (refreshToken != null) {
            authService.logout(refreshToken);
        }
        return ResponseEntity.ok(Map.of("message", "로그아웃 완료"));
    }
}
