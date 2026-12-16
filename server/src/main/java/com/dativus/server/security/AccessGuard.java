package com.dativus.server.security;

import com.dativus.server.entity.ChatSession;
import com.dativus.server.repository.ChatSessionRepository;
import com.dativus.server.repository.WorkspaceMemberRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.stereotype.Component;

import java.util.UUID;

/**
 * 권한 확인을 한곳에 모은다. 누구인지는 로그인 토큰만 믿고,
 * 주소나 본문에 적혀 온 사용자 번호는 토큰과 같은지 비교만 한다.
 * 컨트롤러의 try 블록은 RuntimeException을 400으로 바꾸므로 반드시 try 밖에서 부른다.
 */
@Component
@RequiredArgsConstructor
public class AccessGuard {

    private static final String PERSONAL = "PERSONAL";

    private final WorkspaceMemberRepository memberRepository;
    private final ChatSessionRepository sessionRepository;

    /** 지금 로그인한 사람 */
    public UUID me() {
        Authentication auth = SecurityContextHolder.getContext().getAuthentication();
        if (auth == null || auth.getName() == null) throw new ForbiddenException();
        try {
            return UUID.fromString(auth.getName());
        } catch (IllegalArgumentException e) {
            throw new ForbiddenException();
        }
    }

    /** 요청에 적힌 사용자가 나인지. 비어 있으면 나로 본다. 내 번호를 돌려준다 */
    public String requireSelf(String userId) {
        String me = me().toString();
        if (userId != null && !userId.isBlank() && !me.equalsIgnoreCase(userId.trim())) throw new ForbiddenException();
        return me;
    }

    /** 내가 이 팀(워크스페이스)의 팀원인지 */
    public void requireMember(String workspaceId) {
        requireMember(UUID.fromString(workspaceId));
    }

    public void requireMember(UUID workspaceId) {
        if (!isMember(me(), workspaceId)) throw new ForbiddenException();
    }

    public boolean isMember(UUID userId, UUID workspaceId) {
        return memberRepository.existsByUser_IdAndWorkspace_Id(userId, workspaceId);
    }

    /** 이 채팅방을 쓸 수 있는지: 팀원이어야 하고, 개인 방은 주인만. 없는 방도 똑같이 거절한다 */
    public void requireSession(String sessionId) {
        ChatSession session = sessionRepository.findById(UUID.fromString(sessionId)).orElseThrow(ForbiddenException::new);
        requireMember(session.getWorkspace().getId());
        if (PERSONAL.equals(session.getSessionType()) && !me().equals(session.getUserId())) throw new ForbiddenException();
    }
}
