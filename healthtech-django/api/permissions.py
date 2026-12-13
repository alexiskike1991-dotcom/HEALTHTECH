from rest_framework.permissions import SAFE_METHODS, BasePermission

from .models import PerfilUsuario


def es_admin(user):
    return bool(user and user.is_authenticated and (user.is_staff or user.is_superuser))


def es_medico(user):
    if not (user and user.is_authenticated):
        return False
    perfil = getattr(user, 'perfil', None)
    return bool(perfil and perfil.rol == PerfilUsuario.Rol.MEDICO)


def rol_de(user):
    if es_admin(user):
        return 'admin'
    return 'medico' if es_medico(user) else 'paciente'


class IsMedico(BasePermission):
    """Solo médicos (o administradores)."""
    message = 'Se requiere rol de médico.'

    def has_permission(self, request, view):
        return es_admin(request.user) or es_medico(request.user)


class IsOwnerOrMedicoReadOnly(BasePermission):
    """
    - Paciente (dueño): ve, crea y confirma tomas; no edita ni borra (lo hace el super usuario).
    - Enfermero (rol interno 'medico'): lee todo y solo puede cambiar la HORA de toma; no borra ni edita nada más.
    - Administrador: acceso completo.
    - Cualquier otro caso: 403.
    """
    message = 'No tienes permiso para modificar este recurso.'

    def has_permission(self, request, view):
        return bool(request.user and request.user.is_authenticated)

    def has_object_permission(self, request, view, obj):
        user = request.user
        if es_admin(user):
            return True
        if obj.propietario.pk == user.pk:
            # Paciente: puede ver y confirmar tomas, pero NO modificar ni borrar lo guardado.
            if request.method == 'PATCH' and view.__class__.__name__ == 'MedicamentoViewSet':
                # Excepcion: al escanear una receta nueva, el paciente solo puede actualizar
                # la fecha de su proximo control y las dosis de la semana (nada mas).
                try:
                    campos = set(request.data.keys())
                except Exception:
                    campos = set()
                if campos and campos <= {'proximoControl', 'horarioSemanal'}:
                    return True
            return request.method not in ('PUT', 'PATCH', 'DELETE')
        # Enfermero: ve todo y solo puede cambiar la hora de toma. Eliminar lo hace el super usuario.
        if not es_medico(user):
            return False
        if request.method in SAFE_METHODS:
            return True
        if request.method == 'PATCH' and view.__class__.__name__ == 'MedicamentoViewSet':
            try:
                campos = set(request.data.keys())
            except Exception:
                campos = set()
            return campos == {'horaProgramada'}
        return False
