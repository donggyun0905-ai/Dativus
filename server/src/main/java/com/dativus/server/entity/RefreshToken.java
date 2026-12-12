package com.dativus.server.entity;

import jakarta.persistence.*;
import lombok.*;

import java.time.LocalDateTime;
import java.util.UUID;

@Entity
@Table(name = "refresh_tokens")
@Getter
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class RefreshToken {

    @Id
    @GeneratedValue(strategy = GenerationType.UUID)
    private UUID id;

    @Column(nullable = false, unique = true)
    private String token;

    @Column(nullable = false)
    private UUID userId;

    @Column(nullable = false)
    private LocalDateTime expiresAt;

    @Column(nullable = false)
    private LocalDateTime createdAt;

    /** 어느 기기의 토큰인지: null/"web" = 웹, "desktop" = Dati 앱. 기기마다 하나씩 유지한다 */
    private String device;

    public boolean isExpired() {
        return LocalDateTime.now().isAfter(expiresAt);
    }
}
