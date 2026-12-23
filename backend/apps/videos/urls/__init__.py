"""Routes sous /api/videos/, une par domaine. Aucune adresse n'est partagée entre deux modules."""
from . import clips, instagram, library, montages, processing, tools

urlpatterns = [
    *library.urlpatterns,
    *processing.urlpatterns,
    *clips.urlpatterns,
    *instagram.urlpatterns,
    *montages.urlpatterns,
    *tools.urlpatterns,
]
