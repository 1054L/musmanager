const API_URL = '/api';

export const authService = {
  async login(email, password) {
    const response = await fetch(`${API_URL}/me`, {
      headers: {
        'X-Email': email,
        'X-Password': password
      }
    });

    if (!response.ok) {
      throw new Error('Email o contraseña incorrectos');
    }

    const user = await response.json();
    const authData = {
      ...user,
      password // Storing for Basic Auth simulation
    };

    localStorage.setItem('user', JSON.stringify(authData));
    return authData;
  },

  async register(email, password, role = 'user', ageVerified = false) {
    const response = await fetch(`${API_URL}/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, role, ageVerified })
    });

    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      throw new Error(data.error || `Error en el registro (${response.status})`);
    }

    return response.json();
  },

  async updateProfile(data) {
    const response = await fetch(`${API_URL}/me/update`, {
      method: 'POST',
      headers: { 
        ...this.getAuthHeader(),
        'Content-Type': 'application/json' 
      },
      body: JSON.stringify(data)
    });

    const updatedUser = await response.json();
    const currentLocalUser = this.getUser();
    if (currentLocalUser) {
      const newAuthData = {
        ...currentLocalUser,
        ...updatedUser
      };
      localStorage.setItem('user', JSON.stringify(newAuthData));
    }
    return updatedUser;
  },

  logout() {
    localStorage.removeItem('user');
  },

  getUser() {
    const user = localStorage.getItem('user');
    return user ? JSON.parse(user) : null;
  },

  getAuthHeader() {
    const user = this.getUser();
    if (user && user.email && user.password) {
      return { 'Authorization': `Basic ${btoa(`${user.email}:${user.password}`)}` };
    }
    return {};
  },

  async acceptTerms() {
    const response = await fetch(`${API_URL}/me/accept-terms`, {
      method: 'POST',
      headers: this.getAuthHeader()
    });

    if (!response.ok) {
      throw new Error('Error al aceptar los términos');
    }

    // Update local storage
    const currentLocalUser = this.getUser();
    if (currentLocalUser) {
      const newAuthData = {
        ...currentLocalUser,
        termsAccepted: true
      };
      localStorage.setItem('user', JSON.stringify(newAuthData));
    }

    return response.json();
  },

  async forgotPassword(email, locale = 'es') {
    const response = await fetch(`${API_URL}/auth/forgot-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, locale })
    });

    if (!response.ok) {
      const data = await response.json().catch(() => ({ message: 'Error en el servidor' }));
      throw new Error(data.message || 'Error al procesar la solicitud');
    }

    return response.json();
  },

  async resetPassword(token, password) {
    const response = await fetch(`${API_URL}/auth/reset-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token, password })
    });

    if (!response.ok) {
      const data = await response.json().catch(() => ({ message: 'Error en el servidor' }));
      throw new Error(data.message || 'Error al restablecer la contraseña');
    }

    return response.json();
  }
};

export const tournamentService = {
  async getTournament(uuid) {
    const response = await fetch(`${API_URL}/tournament/${uuid}`, {
      headers: authService.getAuthHeader()
    });
    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}));
      throw new Error(errorData.error || `Error ${response.status}: Torneo no encontrado`);
    }
    return response.json();
  },

  async getManagedTournaments() {
    try {
      const response = await fetch(`${API_URL}/user/tournaments`, {
        headers: authService.getAuthHeader()
      });
      if (!response.ok) {
        let errorData;
        try {
          errorData = await response.json();
        } catch (e) {
          throw new Error(`Error ${response.status}: El servidor no devolvió JSON (posible error de proxy)`);
        }
        throw new Error(errorData.error || `Error ${response.status}`);
      }
      return response.json();
    } catch (err) {
      console.error('getManagedTournaments error:', err);
      throw err;
    }
  },

  async getPublicTournaments() {
    try {
      const response = await fetch(`${API_URL}/public/tournaments`, {
        headers: authService.getAuthHeader()
      });
      if (!response.ok) {
        let errorData;
        try {
          errorData = await response.json();
        } catch (e) {
          throw new Error(`Error ${response.status}: El servidor no devolvió JSON (posible error de proxy)`);
        }
        throw new Error(errorData.error || `Error ${response.status}`);
      }
      return response.json();
    } catch (err) {
      console.error('getPublicTournaments error:', err);
      throw err;
    }
  },

  async createTournament(data) {
    const isFormData = data instanceof FormData;
    const response = await fetch(`${API_URL}/admin/tournament`, {
      method: 'POST',
      headers: {
        ...authService.getAuthHeader(),
        ...(isFormData ? {} : { 'Content-Type': 'application/json' })
      },
      body: isFormData ? data : JSON.stringify(data)
    });

    if (!response.ok) {
      let errorMessage = 'Error al crear el torneo';
      try {
        const errorData = await response.json();
        errorMessage = errorData.error || errorData.detail || errorData.title || errorMessage;
      } catch (e) {
        // Fallback for HTML error pages or empty bodies
        if (response.status === 403) errorMessage = 'No tienes permisos para realizar esta acción';
        else if (response.status === 401) errorMessage = 'Sesión expirada o inválida';
        else errorMessage = `Error del servidor (${response.status})`;
      }
      throw new Error(errorMessage);
    }
    return response.json();
  },

  async updateTournament(uuid, data) {
    const isFormData = data instanceof FormData;
    const headers = {
      ...authService.getAuthHeader()
    };
    if (!isFormData) {
      headers['Content-Type'] = 'application/json';
    }
    const response = await fetch(`${API_URL}/admin/tournament/${uuid}`, {
      method: isFormData ? 'POST' : 'PATCH',
      headers,
      body: isFormData ? data : JSON.stringify(data)
    });

    if (!response.ok) {
      let errorMessage = 'Error al actualizar el torneo';
      try {
        const errorData = await response.json();
        errorMessage = errorData.error || errorData.detail || errorData.title || errorMessage;
      } catch (e) {
        if (response.status === 403) errorMessage = 'No tienes permisos para realizar esta acción';
        else if (response.status === 401) errorMessage = 'Sesión expirada o inválida';
        else errorMessage = `Error del servidor (${response.status})`;
      }
      throw new Error(errorMessage);
    }
    return response.json();
  },

  async deleteTournament(uuid) {
    const response = await fetch(`${API_URL}/admin/tournament/${uuid}`, {
      method: 'DELETE',
      headers: authService.getAuthHeader()
    });

    if (!response.ok) {
      let errorMessage = 'Error al eliminar el torneo';
      try {
        const errorData = await response.json();
        errorMessage = errorData.error || errorMessage;
      } catch (e) {
        if (response.status === 403) errorMessage = 'No tienes permisos para eliminar este torneo';
        else errorMessage = `Error (${response.status})`;
      }
      throw new Error(errorMessage);
    }
    return response.json();
  },

  async enrollTeam(uuid, data) {
    const response = await fetch(`${API_URL}/admin/tournament/${uuid}/enroll-team`, {
      method: 'POST',
      headers: {
        ...authService.getAuthHeader(),
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(data)
    });
    if (!response.ok) {
      let errorMessage = 'Error al inscribir equipo';
      try {
        const errorData = await response.json();
        errorMessage = errorData.error || errorData.detail || errorData.title || errorMessage;
      } catch (e) {
        if (response.status === 403) errorMessage = 'No tienes permisos para realizar esta acción';
        else if (response.status === 401) errorMessage = 'Sesión expirada o inválida';
        else errorMessage = `Error del servidor (${response.status})`;
      }
      throw new Error(errorMessage);
    }
    return response.json();
  },

  async toggleConfirmTeam(registrationId) {
    const response = await fetch(`${API_URL}/admin/tournament/team/${registrationId}/toggle-confirm`, {
      method: 'POST',
      headers: authService.getAuthHeader()
    });
    if (!response.ok) {
      throw new Error('Error al cambiar estado de confirmación');
    }
    return response.json();
  },

  async unenrollTeam(registrationId) {
    const response = await fetch(`${API_URL}/admin/tournament/team/${registrationId}`, {
      method: 'DELETE',
      headers: authService.getAuthHeader()
    });
    if (!response.ok) {
      throw new Error('Error al desapuntar la pareja');
    }
    return response.json();
  },

  async generateGroups(uuid, groupsCount) {
    const formData = new FormData();
    formData.append('groupsCount', groupsCount);
    const response = await fetch(`${API_URL}/admin/tournament/${uuid}/generate-groups`, {
      method: 'POST',
      headers: authService.getAuthHeader(),
      body: formData
    });
    if (!response.ok) {
      let errorMessage = 'Error al generar grupos';
      try {
        const errorData = await response.json();
        errorMessage = errorData.error || errorData.detail || errorData.title || errorMessage;
      } catch (e) {
        if (response.status === 403) errorMessage = 'No tienes permisos para realizar esta acción';
        else if (response.status === 401) errorMessage = 'Sesión expirada o inválida';
        else errorMessage = `Error del servidor (${response.status})`;
      }
      throw new Error(errorMessage);
    }
    return response.json();
  },

  async generateMatches(uuid, options = {}) {
    const response = await fetch(`${API_URL}/admin/tournament/${uuid}/generate-matches`, {
      method: 'POST',
      headers: {
        ...authService.getAuthHeader(),
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(options)
    });
    if (!response.ok) {
      let errorMessage = 'Error al generar partidas';
      try {
        const errorData = await response.json();
        errorMessage = errorData.error || errorData.detail || errorData.title || errorMessage;
      } catch (e) {
        if (response.status === 403) errorMessage = 'No tienes permisos para realizar esta acción';
        else if (response.status === 401) errorMessage = 'Sesión expirada o inválida';
        else errorMessage = `Error del servidor (${response.status})`;
      }
      throw new Error(errorMessage);
    }
    return response.json();
  },

  async generateKnockout(uuid, options = {}) {
    const response = await fetch(`${API_URL}/admin/tournament/${uuid}/generate-knockout`, {
      method: 'POST',
      headers: {
        ...authService.getAuthHeader(),
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(options)
    });
    if (!response.ok) {
      let errorMessage = 'Error al generar el cuadro eliminatorio';
      try {
        const errorData = await response.json();
        errorMessage = errorData.error || errorData.detail || errorData.title || errorMessage;
      } catch (e) {
        if (response.status === 403) errorMessage = 'No tienes permisos para realizar esta acción';
        else if (response.status === 401) errorMessage = 'Sesión expirada o inválida';
        else errorMessage = `Error del servidor (${response.status})`;
      }
      throw new Error(errorMessage);
    }
    return response.json();
  },

  async resetMatches(uuid) {
    const response = await fetch(`${API_URL}/admin/tournament/${uuid}/reset-matches`, {
      method: 'POST',
      headers: authService.getAuthHeader()
    });
    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}));
      throw new Error(errorData.error || 'Error al reiniciar el sorteo');
    }
    return response.json();
  },

  async updateMatchScore(matchId, data) {
    const response = await fetch(`${API_URL}/admin/match/${matchId}/update`, {
      method: 'POST',
      headers: {
        ...authService.getAuthHeader(),
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(data)
    });
    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}));
      throw new Error(errorData.error || 'Error al actualizar resultado');
    }
    return response.json();
  },

  async updateStageDate(matchIds, dateIso) {
    const response = await fetch(`${API_URL}/admin/match/bulk-date`, {
      method: 'PATCH',
      headers: {
        ...authService.getAuthHeader(),
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ matchIds, deadlineDate: dateIso })
    });
    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}));
      throw new Error(errorData.error || 'Error al actualizar la fecha');
    }
    return response.json();
  },

  async getClassification(uuid) {
    const response = await fetch(`${API_URL}/tournament/${uuid}/classification`);
    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}));
      throw new Error(errorData.error || 'Error al cargar clasificación');
    }
    return response.json();
  },

  async getFinalStandings(uuid) {
    const response = await fetch(`${API_URL}/tournament/${uuid}/final-standings`);
    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}));
      throw new Error(errorData.error || 'Error al cargar la clasificación final');
    }
    return response.json();
  },

  async inviteManagers(uuid, invitations) {
    const response = await fetch(`${API_URL}/admin/tournament/${uuid}/managers`, {
      method: 'POST',
      headers: {
        ...authService.getAuthHeader(),
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ invitations })
    });
    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}));
      throw new Error(errorData.error || 'Error al invitar administradores');
    }
    return response.json();
  },

  async removeManager(uuid, payload) {
    const response = await fetch(`${API_URL}/admin/tournament/${uuid}/managers`, {
      method: 'DELETE',
      headers: {
        ...authService.getAuthHeader(),
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(payload)
    });
    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}));
      throw new Error(errorData.error || 'Error al eliminar administrador');
    }
    return response.json();
  }
};

export const playerService = {
  async getPlayers() {
    const response = await fetch(`${API_URL}/players`, {
      headers: authService.getAuthHeader()
    });
    if (!response.ok) throw new Error('Error al cargar jugadores');
    return response.json();
  },
  async createPlayer(data) {
    const response = await fetch(`${API_URL}/admin/player`, {
      method: 'POST',
      headers: { ...authService.getAuthHeader(), 'Content-Type': 'application/json' },
      body: JSON.stringify(data)
    });
    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}));
      throw new Error(errorData.error || 'Error al crear jugador');
    }
    return response.json();
  }
};

export const teamService = {
  async getTeams() {
    const response = await fetch(`${API_URL}/teams`, {
      headers: authService.getAuthHeader()
    });
    if (!response.ok) throw new Error('Error al cargar equipos');
    return response.json();
  },
  async createTeam(data) {
    const response = await fetch(`${API_URL}/admin/team`, {
      method: 'POST',
      headers: { ...authService.getAuthHeader(), 'Content-Type': 'application/json' },
      body: JSON.stringify(data)
    });
    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}));
      throw new Error(errorData.error || 'Error al crear equipo');
    }
    return response.json();
  }
};

export const locationService = {
  async getAll() {
    const response = await fetch(`${API_URL}/location/all`, {
      headers: authService.getAuthHeader()
    });
    if (!response.ok) throw new Error('Error al cargar localizaciones');
    return response.json();
  }
};
