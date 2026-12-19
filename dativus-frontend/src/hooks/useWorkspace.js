import { useState, useEffect } from 'react';
import { apiClient } from '../api/axiosInstance';

export function useWorkspace(currentUserId) {
  // null = 아직 불러오는 중 (토큰 확인·갱신 중 포함). 빈 배열이어야 "소속된 팀이 없습니다"를 보인다
  const [workspaces, setWorkspaces] = useState(null);
  const [newTeamName, setNewTeamName] = useState('');
  const [inviteCode, setInviteCode] = useState('');

  useEffect(() => {
    if (!currentUserId) return;
    apiClient.get(`/api/v1/workspaces/user/${currentUserId}`)
      .then(res => {
        // 401·403 = 로그인 만료 → 곧 로그인 화면으로 넘어가므로 "팀 없음"을 잠깐 보이지 않고 불러오는 중 그대로 둔다
        if (res.status === 401 || res.status === 403) return null;
        return res.ok ? res.json() : [];
      })
      .then(data => { if (data !== null) setWorkspaces(Array.isArray(data) ? data : []); })
      .catch(() => { console.error('방 목록 통신 실패'); setWorkspaces([]); });
  }, [currentUserId]);

  const handleCreateTeam = async () => {
    if (!newTeamName.trim()) { alert('팀 이름을 입력하세요!'); return; }
    try {
      const res = await apiClient.post('/api/v1/workspaces', { name: newTeamName });
      const data = await res.json();
      await handleJoinTeam(data.inviteCode);
    } catch {
      alert('팀 생성 실패!');
    }
  };

  const handleJoinTeam = async (codeToJoin) => {
    const code = codeToJoin || inviteCode;
    if (!code.trim()) { alert('초대 코드를 입력하세요!'); return; }
    try {
      const res = await apiClient.post('/api/v1/workspaces/join', {
        userId: currentUserId,
        inviteCode: code,
      });
      if (res.ok) {
        const data = await res.json();
        localStorage.setItem('token', data.access_token);
        localStorage.setItem('workspace_id', data.workspace_id);
        alert('팀 배정 완료!');
        window.location.reload();
      } else {
        const { error } = await res.json().catch(() => ({}));
        alert(res.status === 429 && error ? error : '유효하지 않은 코드입니다.');
      }
    } catch {
      alert('팀 합류 실패!');
    }
  };

  return {
    workspaces,
    newTeamName, setNewTeamName,
    inviteCode, setInviteCode,
    handleCreateTeam,
    handleJoinTeam,
  };
}
