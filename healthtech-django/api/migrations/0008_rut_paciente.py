from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('api', '0007_receta'),
    ]

    operations = [
        migrations.AddField(
            model_name='perfilusuario',
            name='rut',
            field=models.CharField(blank=True, default='', max_length=12),
        ),
    ]
