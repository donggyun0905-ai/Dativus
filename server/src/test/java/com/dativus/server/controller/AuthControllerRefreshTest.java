package com.dativus.server.controller;

import com.dativus.server.service.AuthService;
import com.dativus.server.service.RefreshRejectedException;
import org.junit.jupiter.api.Test;
import org.springframework.dao.DataAccessResourceFailureException;

import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class AuthControllerRefreshTest {

    private final AuthService service = mock(AuthService.class);
    private final AuthController controller = new AuthController(service);

    @Test
    void rejectedTokenIs401() {
        when(service.refresh("old")).thenThrow(new RefreshRejectedException("만료"));
        assertEquals(401, controller.refresh(Map.of("refresh_token", "old")).getStatusCode().value());
    }

    @Test
    void databaseDownIs503NotLogout() {
        when(service.refresh("ok")).thenThrow(new DataAccessResourceFailureException("DB 연결 실패"));
        assertEquals(503, controller.refresh(Map.of("refresh_token", "ok")).getStatusCode().value());
    }
}
