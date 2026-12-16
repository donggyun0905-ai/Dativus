package com.dativus.server.security;

import com.dativus.server.entity.ChatSession;
import com.dativus.server.entity.Workspace;
import com.dativus.server.repository.ChatSessionRepository;
import com.dativus.server.repository.WorkspaceMemberRepository;
import org.junit.jupiter.api.*;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.test.util.ReflectionTestUtils;

import java.util.*;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

@DisplayName("AccessGuard — 누가 무엇을 볼 수 있는지")
class AccessGuardTest {

    private static final UUID ME = UUID.randomUUID(), MATE = UUID.randomUUID(), STRANGER = UUID.randomUUID();
    private static final UUID TEAM = UUID.randomUUID(), ROOM = UUID.randomUUID();

    private final WorkspaceMemberRepository members = mock(WorkspaceMemberRepository.class);
    private final ChatSessionRepository sessions = mock(ChatSessionRepository.class);
    private final AccessGuard guard = new AccessGuard(members, sessions);

    @BeforeEach
    void team() {
        when(members.existsByUser_IdAndWorkspace_Id(ME, TEAM)).thenReturn(true);
        when(members.existsByUser_IdAndWorkspace_Id(MATE, TEAM)).thenReturn(true);
    }

    @AfterEach
    void logout() { SecurityContextHolder.clearContext(); }

    private void login(Object user) {
        SecurityContextHolder.getContext().setAuthentication(
                new UsernamePasswordAuthenticationToken(user.toString(), null, List.of()));
    }

    private void room(String type, UUID owner) {
        Workspace ws = new Workspace("팀", "ABC123");
        ReflectionTestUtils.setField(ws, "id", TEAM);
        ChatSession s = new ChatSession();
        s.setWorkspace(ws);
        s.setSessionType(type);
        s.setUserId(owner);
        when(sessions.findById(ROOM)).thenReturn(Optional.of(s));
    }

    private void assertForbidden(org.assertj.core.api.ThrowableAssert.ThrowingCallable c) {
        assertThatThrownBy(c).isInstanceOf(ForbiddenException.class);
    }

    @Test @DisplayName("팀 방: 팀원은 되고 남은 안 된다")
    void teamRoom() {
        room("TEAM_CHANNEL", ME);
        login(MATE);
        assertThatCode(() -> guard.requireSession(ROOM.toString())).doesNotThrowAnyException();
        login(STRANGER);
        assertForbidden(() -> guard.requireSession(ROOM.toString()));
        assertForbidden(() -> guard.requireMember(TEAM.toString()));
    }

    @Test @DisplayName("개인 방: 주인만. 같은 팀원도 안 된다")
    void personalRoom() {
        room("PERSONAL", ME);
        login(ME);
        assertThatCode(() -> guard.requireSession(ROOM.toString())).doesNotThrowAnyException();
        login(MATE);
        assertForbidden(() -> guard.requireSession(ROOM.toString()));
    }

    @Test @DisplayName("주인이 안 적힌 개인 방과 없는 방은 아무도 못 본다")
    void unknownRoom() {
        login(ME);
        room("PERSONAL", null);
        assertForbidden(() -> guard.requireSession(ROOM.toString()));
        assertForbidden(() -> guard.requireSession(UUID.randomUUID().toString()));
    }

    @Test @DisplayName("본인 확인: 같거나 비어 있으면 나, 다르면 거절")
    void self() {
        login(ME);
        assertThat(guard.requireSelf(ME.toString())).isEqualTo(ME.toString());
        assertThat(guard.requireSelf("")).isEqualTo(ME.toString());
        assertThat(guard.requireSelf(null)).isEqualTo(ME.toString());
        assertForbidden(() -> guard.requireSelf(MATE.toString()));
    }

    @Test @DisplayName("로그인이 없으면 거절")
    void anonymous() {
        assertForbidden(guard::me);
        login("anonymousUser");
        assertForbidden(guard::me);
    }
}
