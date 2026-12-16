package com.dativus.server.repository;

import com.dativus.server.entity.WorkspaceMember;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.UUID;

public interface WorkspaceMemberRepository extends JpaRepository<WorkspaceMember, Long> {
    boolean existsByUser_IdAndWorkspace_Id(UUID userId, UUID workspaceId);
}
