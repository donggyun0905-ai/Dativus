package com.dativus.server.repository;

import com.dativus.server.entity.RefreshToken;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.Optional;
import java.util.UUID;

public interface RefreshTokenRepository extends JpaRepository<RefreshToken, UUID> {
    Optional<RefreshToken> findByToken(String token);
    void deleteByUserId(UUID userId);
    void deleteByUserIdAndDevice(UUID userId, String device);
    void deleteByUserIdAndDeviceIsNull(UUID userId);
    Optional<RefreshToken> findFirstByUserIdAndDeviceOrderByCreatedAtDesc(UUID userId, String device);
}
