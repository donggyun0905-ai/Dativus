package com.dativus.server.service;

import com.dativus.server.dto.LoginRequest;
import com.dativus.server.dto.LoginResponse;
import com.dativus.server.entity.RefreshToken;
import com.dativus.server.entity.User;
import com.dativus.server.repository.RefreshTokenRepository;
import com.dativus.server.repository.UserRepository;
import com.dativus.server.util.JwtUtil;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDateTime;
import java.util.UUID;

@Slf4j
@Service
@RequiredArgsConstructor
public class AuthService {

    private final UserRepository userRepository;
    private final RefreshTokenRepository refreshTokenRepository;
    private final JwtUtil jwtUtil;
    private final BCryptPasswordEncoder passwordEncoder;

    private static final long REFRESH_TOKEN_DAYS = 7;
    private static final String DESKTOP = "desktop";
    private final DesktopCodeStore desktopCodes;

    @Transactional
    public LoginResponse login(LoginRequest request) {
        User user = userRepository.findByEmail(request.getEmail())
                .orElseThrow(() -> new RuntimeException("가입되지 않은 이메일입니다."));

        if (!passwordEncoder.matches(request.getPassword(), user.getPasswordHash())) {
            throw new RuntimeException("비밀번호가 틀렸습니다.");
        }

        String workspaceId = null;
        if (user.getWorkspaceMembers() != null && !user.getWorkspaceMembers().isEmpty()) {
            workspaceId = user.getWorkspaceMembers().stream()
                    .min(java.util.Comparator.comparing(com.dativus.server.entity.WorkspaceMember::getJoinedAt))
                    .map(member -> member.getWorkspace().getId().toString())
                    .orElse(null);
        }

        String accessToken = jwtUtil.generateToken(user.getId().toString(), workspaceId);
        String refreshToken = createRefreshToken(user.getId(), null);

        return new LoginResponse(accessToken, refreshToken, "Bearer", user.getId().toString(), workspaceId, user.getUsername());
    }

    /** 이미 로그인한 웹 사용자가 Dati 앱으로 넘겨줄 일회용 코드 (2분, 한 번만) */
    public String issueDesktopCode(String userId) {
        return desktopCodes.issue(UUID.fromString(userId));
    }

    /** Dati 앱이 일회용 코드를 토큰으로 바꾼다. 웹 로그인은 그대로 둔다 (기기별 refresh token) */
    public String desktopCodeStatus(String code, String userId) {
        return desktopCodes.status(code, UUID.fromString(userId)).name().toLowerCase();
    }

    /**
     * 웹: 이 계정에 Dati가 연결돼 있는지.
     * Dati의 refresh token은 access token(1시간)이 끝날 때마다 새로 바뀌므로 만든 시각 ≈ 마지막으로 쓴 때(최대 1시간 오차)
     */
    public java.util.Map<String, Object> desktopStatus(String userId) {
        return refreshTokenRepository.findFirstByUserIdAndDeviceOrderByCreatedAtDesc(UUID.fromString(userId), DESKTOP)
                .filter(t -> !t.isExpired())
                .<java.util.Map<String, Object>>map(t -> java.util.Map.of(
                        "connected", true,
                        "lastSeenMinutes", Math.max(0, java.time.Duration.between(t.getCreatedAt(), java.time.LocalDateTime.now()).toMinutes())))
                .orElse(java.util.Map.of("connected", false));
    }

    @Transactional
    public LoginResponse exchangeDesktopCode(String code) {
        UUID userId = desktopCodes.consume(code)
                .orElseThrow(() -> new RuntimeException("코드가 없거나 만료되었습니다. 웹에서 'Dati 켜기'를 다시 눌러 주세요."));
        User user = userRepository.findById(userId)
                .orElseThrow(() -> new RuntimeException("사용자를 찾을 수 없습니다."));
        String workspaceId = firstWorkspaceId(user);
        String accessToken = jwtUtil.generateToken(user.getId().toString(), workspaceId);
        String refreshToken = createRefreshToken(user.getId(), DESKTOP);
        return new LoginResponse(accessToken, refreshToken, "Bearer", user.getId().toString(), workspaceId, user.getUsername());
    }

    private String firstWorkspaceId(User user) {
        if (user.getWorkspaceMembers() == null || user.getWorkspaceMembers().isEmpty()) return null;
        return user.getWorkspaceMembers().stream()
                .min(java.util.Comparator.comparing(com.dativus.server.entity.WorkspaceMember::getJoinedAt))
                .map(member -> member.getWorkspace().getId().toString())
                .orElse(null);
    }

    @Transactional
    public LoginResponse refresh(String refreshTokenValue) {
        RefreshToken stored = refreshTokenRepository.findByToken(refreshTokenValue)
                .orElseThrow(() -> new RefreshRejectedException("유효하지 않은 Refresh Token입니다."));

        if (stored.isExpired()) {
            refreshTokenRepository.delete(stored);
            throw new RefreshRejectedException("Refresh Token이 만료되었습니다. 다시 로그인해 주세요.");
        }

        User user = userRepository.findById(stored.getUserId())
                .orElseThrow(() -> new RefreshRejectedException("사용자를 찾을 수 없습니다."));

        String workspaceId = null;
        if (user.getWorkspaceMembers() != null && !user.getWorkspaceMembers().isEmpty()) {
            workspaceId = user.getWorkspaceMembers().stream()
                    .min(java.util.Comparator.comparing(com.dativus.server.entity.WorkspaceMember::getJoinedAt))
                    .map(member -> member.getWorkspace().getId().toString())
                    .orElse(null);
        }

        // 기존 refresh token 교체 (rotation). 같은 기기 것만 바꾼다
        refreshTokenRepository.delete(stored);
        String newRefreshToken = createRefreshToken(user.getId(), stored.getDevice());
        String newAccessToken = jwtUtil.generateToken(user.getId().toString(), workspaceId);

        return new LoginResponse(newAccessToken, newRefreshToken, "Bearer", user.getId().toString(), workspaceId, user.getUsername());
    }

    @Transactional
    public void logout(String refreshTokenValue) {
        refreshTokenRepository.findByToken(refreshTokenValue)
                .ifPresent(refreshTokenRepository::delete);
    }

    private String createRefreshToken(UUID userId, String device) {
        // 기존 refresh token 삭제 (기기당 1개 유지: 웹과 Dati 앱은 서로 로그아웃시키지 않는다)
        if (device == null) refreshTokenRepository.deleteByUserIdAndDeviceIsNull(userId);
        else refreshTokenRepository.deleteByUserIdAndDevice(userId, device);

        RefreshToken refreshToken = RefreshToken.builder()
                .device(device)
                .token(UUID.randomUUID().toString())
                .userId(userId)
                .createdAt(LocalDateTime.now())
                .expiresAt(LocalDateTime.now().plusDays(REFRESH_TOKEN_DAYS))
                .build();

        return refreshTokenRepository.save(refreshToken).getToken();
    }
}
