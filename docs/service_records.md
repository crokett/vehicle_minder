# Service Records

### Overview
Service records are how you track the service history of each of your vehicles.  You can view them by clicking the "Service Records" tab in the vehicle detail view.

![Vehicle Detail](img/vehicledetailview.png)

### Adding A Service Record
When you add a service record you enter the miles (or hours) on the vehicle at the time of service.  The service record defaults to the current usage (mi, km, or hours) metric on the vehicle, but this can be changed. It is recommenended that you update the current miles or hours on the vehicle before adding a service record if these are different.  This ensures the maintenance item notifications are accurate.  The usage metric (mi/km/hr) on the Service Record cannot be 0 or empty.

You also have a drop down of maintnenace items to select from so that you know what was serviced.  You cannot add a service record for a maintenance item that does not exist on that vehicle.  This ensures that the overdue maintenance detection is accurate.  You can add a cost for the service, and you can add notes - tools uses, part numbers used, etc.  After entering all the information, click "Save Record". 

![Service Records](img/addservicerecord.png)

### Modifying A Service Record
You can modify an existing service record and update the milage. NOTE: You cannot set a usage metric (miles, kilometer or hours) that is more than the current vehicle mileage.  So if your vehicle current mileage in Vehicle Minder is 125,000 miles and you added a service record and performed service at 126,000 miles and want to update the service record to that mileage you must update the mileage on the vehicle first. 
 
![Update Service Record](img/updateservicerecord.png)

### Service Cost Totals
You can calculate total service costs for a vehicle by clicking the "Total Service Costs" button on the vehicle detail view.  This opens a filter dialog where you can filter by start date, end date and keyword. All fields are optional.  Leaving all fields blank totals the entire service history.

![Update Service Record](img/servicecosttotal.png)

### Exporting Service Records

You can export service records for a vehicle by clicking the "Export" button on the vehicle detail view.  This opens a filter dialog where you can filter by start date, end date and keyword. All fields are optional.  Leaving all fields blank exports the entire service history.  Service records are exported as a CSV so the data can be imported into other programs.  

![Update Service Record](img/servicecostexport.png)