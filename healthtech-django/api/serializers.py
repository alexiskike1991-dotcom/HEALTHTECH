import re
from datetime import timedelta

from django.contrib.auth import authenticate
from django.contrib.auth.models import User
from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import IntegrityError
from django.utils import timezone
from rest_framework import serializers

from .exceptions import CredencialesIncorrectas
from .ia import DIAS
from .models import Medicamento, PerfilUsuario, RegistroINR, RegistroToma
from .permissions import es_admin, rol_de
from .rut import normalizar_rut


INR_MIN, INR_MAX = 0.5, 10.0


DOSIS_RE = re.compile(r'^(?:\d{1,2}(?:[.,]\d{1,2})?|[1-9]\d?/[1-9]\d?|\d{1,2}\+[1-9]\d?/[1-9]\d?)$')

PROHIBIDOS_RE = re.compile(r'[<>\x00-\x08\x0b\x0c\x0e-\x1f]')


def limpiar_texto(valor):
    """Rechaza < > y caracteres de control (anti XSS/inyección) y normaliza espacios."""
    valor = str(valor)
    if PROHIBIDOS_RE.search(valor):
        raise serializers.ValidationError('No se permiten los caracteres < > ni caracteres de control.')
    return ' '.join(valor.split())


DOSIS_MAX = 10  # comprimidos por toma: más que esto es casi seguro un error de tipeo


def valor_dosis(texto):
    """Convierte 1, 1/2, 1+1/4 o 1,5 a número (para poner un tope razonable)."""
    texto = texto.replace(',', '.')
    total = 0.0
    for parte in texto.split('+'):
        if '/' in parte:
            a, b = parte.split('/')
            total += float(a) / float(b)
        else:
            total += float(parte)
    return total


def validar_dosis(valor):
    texto = '' if valor is None else str(valor).strip()
    if isinstance(valor, bool):
        raise serializers.ValidationError('Dosis inválida.')
    if texto and not DOSIS_RE.match(texto):
        raise serializers.ValidationError(f'Dosis inválida: "{texto}". Usa formatos como 1, 1/2 o 1+1/4.')
    if texto and valor_dosis(texto) > DOSIS_MAX:
        raise serializers.ValidationError(f'Dosis demasiado alta: "{texto}". El máximo permitido es {DOSIS_MAX} por toma.')
    return texto


def validar_nombre_persona(valor):
    """Nombre y apellido reales: solo letras, espacios, guion, apóstrofe o punto; al menos 2 palabras."""
    valor = limpiar_texto(valor)
    if any(not (c.isalpha() or c in " '-.") for c in valor):
        raise serializers.ValidationError('El nombre solo puede tener letras (sin números ni símbolos).')
    palabras = [p for p in re.split(r"[ ]+", valor) if sum(c.isalpha() for c in p) >= 2]
    if len(palabras) < 2:
        raise serializers.ValidationError('Escribe tu nombre y apellido (por ejemplo: Ana Pérez).')
    return valor



class UsuarioSerializer(serializers.ModelSerializer):
    nombre = serializers.CharField(source='first_name', read_only=True)
    rol = serializers.SerializerMethodField()
    rut = serializers.SerializerMethodField()

    class Meta:
        model = User
        fields = ('id', 'nombre', 'email', 'rol', 'rut')
        read_only_fields = fields

    def get_rol(self, obj):
        return rol_de(obj)

    def get_rut(self, obj):
        perfil = getattr(obj, 'perfil', None)
        return perfil.rut if perfil else ''


class RegistroUsuarioSerializer(serializers.Serializer):
    """El rol NO es un campo de entrada: todo registro público es 'paciente' (anti escalada de privilegios)."""
    nombre = serializers.CharField(min_length=2, max_length=100)
    email = serializers.EmailField(max_length=150)
    rut = serializers.CharField(max_length=20)
    password = serializers.CharField(write_only=True, min_length=8, max_length=128,
                                     style={'input_type': 'password'})

    def validate_nombre(self, value):
        return validar_nombre_persona(value)

    def validate_rut(self, value):
        rut = normalizar_rut(value)
        if not rut:
            raise serializers.ValidationError('El RUT no es válido. Escríbelo con su dígito verificador, por ejemplo 12.345.678-5.')
        if PerfilUsuario.objects.filter(rut=rut).exists():
            raise serializers.ValidationError('Este RUT ya tiene una cuenta registrada.')
        return rut

    def validate_email(self, value):
        value = value.strip().lower()
        dominio = value.rsplit('@', 1)[-1]
        if '.' not in dominio or dominio.startswith('.') or dominio.endswith('.') or '..' in value:
            raise serializers.ValidationError('Escribe un correo completo, por ejemplo nombre@dominio.cl.')
        if User.objects.filter(username__iexact=value).exists():
            raise serializers.ValidationError('Este correo ya está registrado.')
        return value

    def validate(self, attrs):
        usuario_tmp = User(username=attrs['email'], email=attrs['email'], first_name=attrs['nombre'])
        try:
            validate_password(attrs['password'], user=usuario_tmp)
        except DjangoValidationError as exc:
            raise serializers.ValidationError({'password': list(exc.messages)})
        return attrs

    def create(self, validated_data):
        try:
            user = User.objects.create_user(
                username=validated_data['email'], email=validated_data['email'],
                password=validated_data['password'], first_name=validated_data['nombre'],
            )
            PerfilUsuario.objects.filter(usuario=user).update(rut=validated_data['rut'])
            return User.objects.get(pk=user.pk)
        except IntegrityError:  
            raise serializers.ValidationError({'email': ['Este correo ya está registrado.']})


class LoginSerializer(serializers.Serializer):
    email = serializers.EmailField(write_only=True)
    password = serializers.CharField(write_only=True, style={'input_type': 'password'})

    def validate(self, attrs):
        user = authenticate(request=self.context.get('request'),
                            username=attrs['email'].strip().lower(), password=attrs['password'])
        if user is None or not user.is_active:
            
            raise CredencialesIncorrectas()
        attrs['user'] = user
        return attrs



class MedicamentoSerializer(serializers.ModelSerializer):
    nombre = serializers.CharField(min_length=2, max_length=100)
    unidadPastilla = serializers.CharField(max_length=100)

    class Meta:
        model = Medicamento
        fields = ('id', 'usuario', 'nombre', 'unidadPastilla', 'horaProgramada', 'horarioSemanal',
                  'periodicidad', 'proximoControl', 'confirmadaHoy', 'fechaUltimaConfirmacion')
        
        read_only_fields = ('id', 'usuario', 'confirmadaHoy', 'fechaUltimaConfirmacion')

    def validate_nombre(self, value):
        value = limpiar_texto(value)
        user = self.context['request'].user if self.context.get('request') else None
        if self.instance is None and user is not None and Medicamento.objects.filter(
                usuario=user, nombre__iexact=value).exists():
            raise serializers.ValidationError(f'Ya tienes cargado "{value}". Edítalo en lugar de crearlo de nuevo.')
        return value

    def validate_unidadPastilla(self, value):
        return limpiar_texto(value)

    def validate_periodicidad(self, value):
        return limpiar_texto(value)

    def validate_horarioSemanal(self, value):
        if not isinstance(value, dict):
            raise serializers.ValidationError('Debe ser un objeto con los 7 días de la semana.')
        faltan = [d for d in DIAS if d not in value]
        sobran = [k for k in value if k not in DIAS]
        if faltan or sobran:
            raise serializers.ValidationError(
                f'Claves inválidas. Faltan: {faltan or "ninguna"}. No permitidas: {sobran or "ninguna"}.')
        limpio = {}
        for dia in DIAS:
            try:
                limpio[dia] = validar_dosis(value[dia])
            except serializers.ValidationError as exc:
                raise serializers.ValidationError({dia: exc.detail})
        if not any(limpio.values()):
            raise serializers.ValidationError('Debe indicar la dosis de al menos un día.')
        return limpio

    def validate_proximoControl(self, value):
        sin_cambios = self.instance is not None and self.instance.proximoControl == value
        if value and value < timezone.localdate() and not sin_cambios:
            raise serializers.ValidationError('La fecha del próximo control no puede estar en el pasado.')
        if value and value > timezone.localdate() + timedelta(days=730):
            raise serializers.ValidationError('La fecha del próximo control es demasiado lejana.')
        return value

    def to_representation(self, instance):
        datos = super().to_representation(instance)
        
        datos['confirmadaHoy'] = instance.fechaUltimaConfirmacion == timezone.localdate()
        return datos



class RegistroINRSerializer(serializers.ModelSerializer):
    class Meta:
        model = RegistroINR
        fields = ('id', 'usuario', 'valorINR', 'rangoTerapeuticoMin', 'rangoTerapeuticoMax',
                  'estadoAlerta', 'fechaLectura')
        read_only_fields = ('id', 'usuario', 'estadoAlerta')
        extra_kwargs = {'fechaLectura': {'required': False}}

    @staticmethod
    def _en_rango(valor, campo):
        if not INR_MIN <= valor <= INR_MAX:
            raise serializers.ValidationError(f'{campo} debe estar entre {INR_MIN} y {INR_MAX}.')
        return valor

    def validate_valorINR(self, value):
        return self._en_rango(value, 'El INR')

    def validate_rangoTerapeuticoMin(self, value):
        return self._en_rango(value, 'El mínimo del rango')

    def validate_rangoTerapeuticoMax(self, value):
        return self._en_rango(value, 'El máximo del rango')

    def validate_fechaLectura(self, value):
        if value > timezone.now() + timedelta(days=1):
            raise serializers.ValidationError('La fecha de la lectura no puede estar en el futuro.')
        if value.year < 2000:
            raise serializers.ValidationError('La fecha de la lectura no es válida.')
        return value

    def validate(self, attrs):
        minimo = attrs.get('rangoTerapeuticoMin', getattr(self.instance, 'rangoTerapeuticoMin', None))
        maximo = attrs.get('rangoTerapeuticoMax', getattr(self.instance, 'rangoTerapeuticoMax', None))
        if minimo is not None and maximo is not None and minimo >= maximo:
            raise serializers.ValidationError(
                {'rangoTerapeuticoMin': ['El mínimo debe ser menor que el máximo del rango.']})
        return attrs



class RegistroTomaSerializer(serializers.ModelSerializer):
    medicamentoNombre = serializers.CharField(source='medicamento.nombre', read_only=True)

    class Meta:
        model = RegistroToma
        fields = ('id', 'medicamento', 'medicamentoNombre', 'fechaHora', 'estado', 'dosis', 'notas')
        read_only_fields = ('id',)

    def validate_medicamento(self, value):
        user = self.context['request'].user
        if not (es_admin(user) or value.usuario_id == user.pk):
            
            raise serializers.ValidationError('El medicamento no existe o no te pertenece.')
        return value

    def validate_fechaHora(self, value):
        if value > timezone.now() + timedelta(minutes=5):
            raise serializers.ValidationError('La fecha y hora de la toma no puede estar en el futuro.')
        return value

    def validate_dosis(self, value):
        return validar_dosis(value)

    def validate_notas(self, value):
        return limpiar_texto(value)
