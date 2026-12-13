import secrets

from django.contrib.auth.models import User
from django.db import models
from django.utils import timezone


class PerfilUsuario(models.Model):
    """Perfil 1-a-1 con User: guarda el rol usado para el control de acceso."""

    class Rol(models.TextChoices):
        PACIENTE = 'paciente', 'Paciente'
        MEDICO = 'medico', 'Enfermero/a'

    usuario = models.OneToOneField(User, on_delete=models.CASCADE, related_name='perfil')
    rol = models.CharField(max_length=20, choices=Rol.choices, default=Rol.PACIENTE)
    # RUT normalizado (ej. 17821966-9). Se usa solo para comprobar que la receta escaneada es del titular.
    rut = models.CharField(max_length=12, blank=True, default='')
    creado = models.DateTimeField(auto_now_add=True)

    def __str__(self):
        return f'{self.usuario.username} ({self.rol})'


class Medicamento(models.Model):
    # Un usuario tiene muchos medicamentos (One-to-Many)
    usuario = models.ForeignKey(User, on_delete=models.CASCADE, related_name='medicamentos')
    nombre = models.CharField(max_length=100)
    unidadPastilla = models.CharField(max_length=100)
    horaProgramada = models.TimeField()
    # Ej.: {"lunes": "1", "martes": "1/2", ..., "domingo": ""}
    horarioSemanal = models.JSONField()
    periodicidad = models.CharField(max_length=50, default='semanal')
    proximoControl = models.DateField(null=True, blank=True)
    confirmadaHoy = models.BooleanField(default=False)
    fechaUltimaConfirmacion = models.DateField(null=True, blank=True)

    class Meta:
        ordering = ['nombre', 'id']

    def __str__(self):
        return self.nombre

    @property
    def propietario(self):
        return self.usuario


class RegistroToma(models.Model):
    """Cada vez que el paciente toma (u omite) un medicamento (One-to-Many con Medicamento)."""

    class Estado(models.TextChoices):
        TOMADA = 'tomada', 'Tomada'
        OMITIDA = 'omitida', 'Omitida'

    medicamento = models.ForeignKey(Medicamento, on_delete=models.CASCADE, related_name='tomas')
    fechaHora = models.DateTimeField(default=timezone.now)
    estado = models.CharField(max_length=10, choices=Estado.choices, default=Estado.TOMADA)
    dosis = models.CharField(max_length=20, blank=True, default='')
    notas = models.CharField(max_length=255, blank=True, default='')

    class Meta:
        ordering = ['-fechaHora', '-id']

    def __str__(self):
        return f'{self.medicamento.nombre} - {self.estado} ({self.fechaHora:%d-%m-%Y %H:%M})'

    @property
    def propietario(self):
        return self.medicamento.usuario


class RegistroINR(models.Model):
    # Un usuario tiene muchas lecturas de INR (One-to-Many)
    usuario = models.ForeignKey(User, on_delete=models.CASCADE, related_name='registros_inr')
    valorINR = models.FloatField()
    rangoTerapeuticoMin = models.FloatField()
    rangoTerapeuticoMax = models.FloatField()
    # La app NO interpreta resultados clínicos: siempre queda "sin_evaluar".
    estadoAlerta = models.CharField(max_length=20, default='sin_evaluar')
    fechaLectura = models.DateTimeField(default=timezone.now)

    class Meta:
        ordering = ['-fechaLectura', '-id']

    def __str__(self):
        return f'INR {self.valorINR} - {self.usuario.username}'

    @property
    def propietario(self):
        return self.usuario


def _nuevo_token():
    return secrets.token_urlsafe(24)


class EnlaceCuidador(models.Model):
    """Enlace secreto y permanente (el del QR) para que un cuidador vea, SOLO LECTURA, la ficha del paciente."""

    usuario = models.OneToOneField(User, on_delete=models.CASCADE, related_name='enlace_cuidador')
    token = models.CharField(max_length=64, unique=True, default=_nuevo_token, db_index=True)
    # Datos que solo existen en el navegador del paciente (médico, diagnósticos, controles).
    ficha = models.JSONField(default=dict, blank=True)
    creado = models.DateTimeField(auto_now_add=True)

    def regenerar(self):
        self.token = _nuevo_token()
        self.save(update_fields=['token'])

    def __str__(self):
        return f'Enlace cuidador de {self.usuario.username}'


class Receta(models.Model):
    """Biblioteca de recetas: foto de la hoja (ya normalizada) + los datos que leyó la IA, como respaldo del paciente."""

    usuario = models.ForeignKey(User, on_delete=models.CASCADE, related_name='recetas')
    imagen = models.BinaryField()
    datos = models.JSONField(default=dict, blank=True)
    creada = models.DateTimeField(default=timezone.now)

    class Meta:
        ordering = ['-creada', '-id']

    def __str__(self):
        return f'Receta {self.id} - {self.usuario.username}'

    @property
    def propietario(self):
        return self.usuario
